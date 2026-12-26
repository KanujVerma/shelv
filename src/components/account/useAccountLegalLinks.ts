import { useState } from 'react';
import { Linking } from 'react-native';
import { openCustomerAccountLink } from '../../presentation/customer-journey/accountLinks';

export function useAccountLegalLinks() {
  const [privacyError, setPrivacyError] = useState<string | null>(null);
  const [helpError, setHelpError] = useState<string | null>(null);
  const open = async (
    section: 'privacy' | 'help',
    label: 'Privacy Policy' | 'Privacy Choices' | 'Help & feedback',
    url: string,
  ) => {
    if (section === 'privacy') setPrivacyError(null);
    else setHelpError(null);
    const result = await openCustomerAccountLink(label, url, Linking);
    if (section === 'privacy') setPrivacyError(result.error);
    else setHelpError(result.error);
  };
  return { privacyError, helpError, open };
}
