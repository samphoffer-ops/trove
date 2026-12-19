import { Stack } from 'expo-router';
import { Colors } from '@/lib/theme';

// No WebFrame: AuthShell lays the auth screens out for phone and desktop widths itself.
export default function AuthLayout() {
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: Colors.bg } }} />;
}
