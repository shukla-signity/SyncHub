import { z } from 'zod';

/** Matches the api's Better Auth setting (minPasswordLength: 12). Better Auth's maximum is 128. */
export const PASSWORD_MIN = 12;

const email = z.string().trim().toLowerCase().email('Enter a valid email address.');
const newPassword = z
  .string()
  .min(PASSWORD_MIN, `Use at least ${PASSWORD_MIN} characters.`)
  .max(128, 'Use at most 128 characters.');

export const signUpSchema = z
  .object({
    name: z.string().trim().min(1, 'Enter your name.').max(80, 'Use at most 80 characters.'),
    email,
    password: newPassword,
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, {
    path: ['confirm'],
    message: 'The passwords do not match.',
  });

export const signInSchema = z.object({
  email,
  password: z.string().min(1, 'Enter your password.'),
});

export const totpSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6-digit code from your app.'),
  trustDevice: z.boolean(),
});

export const backupCodeSchema = z.object({
  code: z.string().trim().min(1, 'Enter one of your backup codes.'),
});

export const forgotPasswordSchema = z.object({ email });

export const resetPasswordSchema = z
  .object({ password: newPassword, confirm: z.string() })
  .refine((v) => v.password === v.confirm, {
    path: ['confirm'],
    message: 'The passwords do not match.',
  });

export type SignUpValues = z.infer<typeof signUpSchema>;
export type SignInValues = z.infer<typeof signInSchema>;

/** Same limits as the api's POST /v1/tenants. */
export const companySchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Use at least 2 characters.')
    .max(80, 'Use at most 80 characters.'),
});

export type CompanyValues = z.infer<typeof companySchema>;

export const passwordConfirmSchema = z.object({
  password: z.string().min(1, 'Enter your password.'),
});

export const totpCodeSchema = totpSchema.pick({ code: true });

export type PasswordConfirmValues = z.infer<typeof passwordConfirmSchema>;
export type TotpCodeValues = z.infer<typeof totpCodeSchema>;
