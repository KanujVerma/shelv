import { publicEnvironment } from '@/src/config/environment';
import { isRemoteServiceEnabled } from '@/src/services/DeriveService';
import { useAuthStore } from '@/src/stores/authStore';
import { useBootstrapStore } from '@/src/stores/bootstrapStore';
import { resolveAuthRoute, type AuthRouteDestination } from '@/src/utils/authRouting';
import { resolveShellPresentation } from '@/src/utils/shellPresentation';

/** Resolves the destination after password or OTP sign-in completes. */
export function resolvePostAuthRoute(): '/' | AuthRouteDestination['route'] {
  const remoteEnabled = isRemoteServiceEnabled();
  if (
    resolveShellPresentation({
      buildFlavor: publicEnvironment.buildFlavor,
      remoteEnabled,
      supabaseUrl: publicEnvironment.supabaseUrl,
    }) === 'hosted_free_integration'
  ) {
    return '/';
  }
  const bootstrap = useBootstrapStore.getState();
  return resolveAuthRoute({
    remoteEnabled,
    authStatus: 'SIGNED_IN',
    isOnboardingCompleted: false,
    profileResolution: bootstrap.status,
    sessionUserId: useAuthStore.getState().sessionUserId,
    resolvedUserId: bootstrap.resolvedUserId,
    bootstrapState: bootstrap.bootstrapState,
  }).route;
}
