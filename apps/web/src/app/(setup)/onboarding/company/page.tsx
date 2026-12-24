import type { Metadata } from 'next';
import { CreateCompanyForm } from '@/components/gate/create-company-form';

export const metadata: Metadata = { title: 'Create your company · SyncHub' };

export default function OnboardingCompanyPage() {
  return <CreateCompanyForm />;
}
