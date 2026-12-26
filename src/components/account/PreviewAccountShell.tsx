import React from 'react';
import { publicLegalLinks } from '../../config/environment';
import { AccountSettingsShell } from './AccountSettingsShell';
import { getAccountSettingsPresentation } from './accountSettingsPresentation';
import { useAccountLegalLinks } from './useAccountLegalLinks';

/** Development preview has privacy and help, and no canonical account to act on. */
export function PreviewAccountShell() {
  const { privacyError, helpError, open } = useAccountLegalLinks();
  return (
    <AccountSettingsShell
      presentation={getAccountSettingsPresentation({ kind: 'preview' })}
      privacyError={privacyError}
      helpError={helpError}
      onOpenPrivacy={() => void open('privacy', 'Privacy Policy', publicLegalLinks.privacyUrl)}
      onOpenPrivacyChoices={() => void open('privacy', 'Privacy Choices', publicLegalLinks.privacyChoicesUrl)}
      onOpenHelp={() => void open('help', 'Help & feedback', publicLegalLinks.supportUrl)}
    />
  );
}
