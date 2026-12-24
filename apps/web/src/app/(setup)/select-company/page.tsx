import type { Metadata } from 'next';
import { SelectCompany } from '@/components/gate/select-company';

export const metadata: Metadata = { title: 'Choose a company · SyncHub' };

export default function SelectCompanyPage() {
  return <SelectCompany />;
}
