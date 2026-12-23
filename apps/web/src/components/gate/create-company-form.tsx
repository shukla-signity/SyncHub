'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { FormField } from '@/components/form-field';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { api } from '@/lib/api';
import { ME_QUERY_KEY, MFA_SETUP_PATH, SELECT_COMPANY_PATH } from '@/lib/me';
import { companySchema, type CompanyValues } from '@/lib/schemas';
import { useMe } from './app-gate';

type Created = { id: string; name: string; role: string; mfaSetupRequired: boolean };

export function CreateCompanyForm() {
  const me = useMe();
  const router = useRouter();
  const queryClient = useQueryClient();
  const hasCompanies = me.companies.some((c) => c.status === 'active');
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<CompanyValues>({ resolver: zodResolver(companySchema) });

  const create = useMutation({
    mutationFn: (values: CompanyValues) =>
      api<Created>('/v1/tenants', { method: 'POST', body: values }),
    onSuccess: async (created) => {
      // The api made it the active company for this session; refresh what the gate knows.
      await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
      router.replace(created.mfaSetupRequired ? MFA_SETUP_PATH : '/');
    },
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>{hasCompanies ? 'Create another company' : 'Create your company'}</CardTitle>
        <CardDescription>
          A company holds your connected tools, customers and team. You will be its owner.
        </CardDescription>
      </CardHeader>
      <form
        onSubmit={handleSubmit((values) => create.mutate(values))}
        noValidate
        className="space-y-4"
      >
        <FormField
          label="Company name"
          autoComplete="organization"
          autoFocus
          error={errors.name}
          {...register('name')}
        />
        <Button type="submit" className="w-full" loading={create.isPending}>
          Create company
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted-foreground">
        {hasCompanies ? (
          <Link href={SELECT_COMPANY_PATH} className="text-primary hover:underline">
            Back to my companies
          </Link>
        ) : (
          'Were you invited to a company? Open the link in the invitation email.'
        )}
      </p>
    </Card>
  );
}
