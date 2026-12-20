import { useEffect, useState } from 'react';
import { View, Text, TextInput, Pressable } from 'react-native';
import { Link } from 'expo-router';
import { supabase } from '@/lib/supabase';
import { Colors } from '@/lib/theme';
import { AuthShell, authStyles as styles } from '@/components/AuthShell';
import { GoogleIcon } from '@/components/Icons';
import { notify } from '@/lib/alerts';
import { authErrorMessage, validateSignIn } from '@/lib/authErrors';
import { isAppleSignInAvailable, loadAppleAuth, signInWithApple } from '@/lib/appleAuth';
import { signInWithGoogle } from '@/lib/googleAuth';

// HIG minimum touch target; the system Apple button is drawn at this height.
const APPLE_BUTTON_HEIGHT = 48;

export default function SignIn() {
  const [email,    setEmail]    = useState('');
  const [password, setPassword] = useState('');
  const [loading,  setLoading]  = useState(false);
  // False on web and anywhere the system Apple sheet isn't available.
  const [appleAvailable, setAppleAvailable] = useState(false);

  useEffect(() => {
    isAppleSignInAvailable().then(setAppleAvailable);
  }, []);

  async function signIn() {
    const invalid = validateSignIn(email, password);
    if (invalid) { notify(invalid.title, invalid.message); return; }
    setLoading(true);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error) {
      const { title, message } = authErrorMessage(error);
      notify(title, message);
    }
    setLoading(false);
  }

  const AppleAuthentication = appleAvailable ? loadAppleAuth()?.AppleAuthentication : undefined;

  async function appleSignIn() {
    if (loading) return;
    setLoading(true);
    try {
      await signInWithApple();
    } catch (e: any) {
      notify('Sign in with Apple failed', e?.message);
    }
    setLoading(false);
  }

  async function googleSignIn() {
    if (loading) return;
    setLoading(true);
    try {
      await signInWithGoogle();
    } catch (e: any) {
      notify('Sign in with Google failed', e?.message);
    }
    setLoading(false);
  }

  return (
    <AuthShell
      kicker="Sign in"
      title="Welcome back."
      subtitle="Pick up where you left off."
      footer={
        <Link href="/(auth)/sign-up" asChild>
          <Pressable style={styles.link} accessibilityRole="link">
            <Text style={styles.linkText}>
              New to Trove? <Text style={styles.linkAccent}>Create an account</Text>
            </Text>
          </Pressable>
        </Link>
      }
    >
      <View style={styles.fields}>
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
          textContentType="password"
          autoComplete="current-password"
          onSubmitEditing={signIn}
        />
      </View>

      <Pressable style={[styles.btn, loading && styles.btnDisabled]} onPress={signIn} disabled={loading} accessibilityRole="button">
        <Text style={styles.btnText}>{loading ? 'Signing in…' : 'Sign in'}</Text>
      </Pressable>

      <View style={styles.dividerRow}>
        <View style={styles.dividerLine} />
        <Text style={styles.dividerText}>Or continue with</Text>
        <View style={styles.dividerLine} />
      </View>

      <View style={styles.oauthGroup}>
        {/* The system button, per Apple's HIG: Apple draws the logo, label
            and colors, and it leads the group so no other option is
            more prominent. */}
        {AppleAuthentication && (
          <AppleAuthentication.AppleAuthenticationButton
            buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN}
            buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
            cornerRadius={APPLE_BUTTON_HEIGHT / 2}
            style={{ width: '100%', height: APPLE_BUTTON_HEIGHT }}
            onPress={appleSignIn}
          />
        )}
        <Pressable
          style={[styles.oauthBtn, loading && styles.btnDisabled]}
          onPress={googleSignIn}
          disabled={loading}
          accessibilityRole="button"
        >
          <GoogleIcon size={16} />
          <Text style={styles.oauthText}>Sign in with Google</Text>
        </Pressable>
      </View>
    </AuthShell>
  );
}
