export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-muted px-4 py-12">
      <p className="mb-6 text-lg font-semibold tracking-tight">SyncHub</p>
      <div className="w-full max-w-sm">{children}</div>
    </main>
  );
}
