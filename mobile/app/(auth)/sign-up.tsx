import { useEffect, useState } from 'react';
import { View, Text, TextInput, Pressable } from 'react-native';
import { Link } from 'expo-router';
import { supabase } from '@/lib/supabase';
import { Colors } from '@/lib/theme';
import { AuthShell, authStyles as styles } from '@/components/AuthShell';
import { GoogleIcon } from '@/components/Icons';
import { notify } from '@/lib/alerts';
import { ALREADY_REGISTERED, authErrorMessage, validateSignUp } from '@/lib/authErrors';
import { isAppleSignInAvailable, loadAppleAuth, signInWithApple } from '@/lib/appleAuth';
import { signInWithGoogle } from '@/lib/googleAuth';

// HIG minimum touch target; the system Apple button is drawn at this height.
const APPLE_BUTTON_HEIGHT = 48;

// Shares AuthShell with sign-in, so the two read as one flow.
export default function SignUp() {
  const [username, setUsername] = useState('');
  const [email,    setEmail]    = useState('');
  const [password, setPassword] = useState('');
  const [loading,  setLoading]  = useState(false);
  // False on web and anywhere the system Apple sheet isn't available.
  const [appleAvailable, setAppleAvailable] = useState(false);

  useEffect(() => {
    isAppleSignInAvailable().then(setAppleAvailable);
  }, []);

  async function signUp() {
    const invalid = validateSignUp(username, email, password);
    if (invalid) { notify(invalid.title, invalid.message); return; }
    setLoading(true);
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: { data: { username: username.trim().toLowerCase(), display_name: username.trim() } },
    });
    if (error) {
      const { title, message } = authErrorMessage(error);
      notify(title, message);
    } else if (data.user && data.user.identities?.length === 0) {
      // With email confirmation on, Supabase hides existing accounts by
      // returning a user with no identities instead of an error.
      notify(ALREADY_REGISTERED.title, ALREADY_REGISTERED.message);
    } else notify('Check your email', 'Click the confirmation link to activate your account.');
    setLoading(false);
  }

  const AppleAuthentication = appleAvailable ? loadAppleAuth()?.AppleAuthentication : undefined;

  // Apple creates the account on first use, so sign-up and sign-in share a flow.
  async function appleSignUp() {
    if (loading) return;
    setLoading(true);
    try {
      await signInWithApple();
    } catch (e: any) {
      notify('Sign up with Apple failed', e?.message);
    }
    setLoading(false);
  }

  // Google also creates the account on first use.
  async function googleSignUp() {
    if (loading) return;
    setLoading(true);
    try {
      await signInWithGoogle();
    } catch (e: any) {
      notify('Sign up with Google failed', e?.message);
    }
    setLoading(false);
  }

  return (
    <AuthShell
      kicker="Create an account"
      title="Join Trove."
      subtitle="Discover things worth keeping."
      footer={
        <Link href="/(auth)/sign-in" asChild>
          <Pressable style={styles.link} accessibilityRole="link">
            <Text style={styles.linkText}>
              Already have an account? <Text style={styles.linkAccent}>Sign in</Text>
            </Text>
          </Pressable>
        </Link>
      }
    >
      <View style={styles.fields}>
        <TextInput
          style={styles.input}
          placeholder="Username"
          placeholderTextColor={Colors.textLight}
          value={username}
          onChangeText={setUsername}
          autoCapitalize="none"
          textContentType="username"
          autoComplete="username-new"
        />
        <TextInput
          style={styles.input}
          placeholder="Email address"
          placeholderTextColor={Colors.textLight}
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          keyboardType="email-address"
          textContentType="emailAddress"
          autoComplete="email"
        />
        <TextInput
          style={styles.input}
          placeholder="Password"
          placeholderTextColor={Colors.textLight}
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          textContentType="newPassword"
          autoComplete="new-password"
          onSubmitEditing={signUp}
        />
      </View>

      <Pressable style={[styles.btn, loading && styles.btnDisabled]} onPress={signUp} disabled={loading} accessibilityRole="button">
        <Text style={styles.btnText}>{loading ? 'Creating account…' : 'Create account'}</Text>
      </Pressable>

      <View style={styles.dividerRow}>
        <View style={styles.dividerLine} />
        <Text style={styles.dividerText}>Or continue with</Text>
        <View style={styles.dividerLine} />
      </View>

      <View style={styles.oauthGroup}>
        {/* The system button leads the group, as on sign-in (Apple's HIG). */}
        {AppleAuthentication && (
          <AppleAuthentication.AppleAuthenticationButton
            buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_UP}
            buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
            cornerRadius={APPLE_BUTTON_HEIGHT / 2}
            style={{ width: '100%', height: APPLE_BUTTON_HEIGHT }}
            onPress={appleSignUp}
          />
        )}
        <Pressable
          style={[styles.oauthBtn, loading && styles.btnDisabled]}
          onPress={googleSignUp}
          disabled={loading}
          accessibilityRole="button"
        >
          <GoogleIcon size={16} />
          <Text style={styles.oauthText}>Sign up with Google</Text>
        </Pressable>
      </View>

      <Text style={styles.legal}>
        By creating an account you agree to Trove's{' '}
        <Link href="/terms"><Text style={styles.legalLink}>Terms of Service</Text></Link>
        {' '}and{' '}
        <Link href="/privacy-policy"><Text style={styles.legalLink}>Privacy Policy</Text></Link>.
      </Text>
    </AuthShell>
  );
}
