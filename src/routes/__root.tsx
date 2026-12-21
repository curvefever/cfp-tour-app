/// <reference types="vite/client" />
import type { ReactNode } from 'react';
import { createRootRoute, HeadContent, Outlet, Scripts } from '@tanstack/react-router';
import { AuthProvider } from '../features/auth/AuthProvider';
import { getInitialAuth } from '../features/auth/server/auth.server-fns';
import '@/styles.css';

export const Route = createRootRoute({
  loader: () => getInitialAuth(),
  // The router loads again on every address change, a tab change included; without this each one would call the server
  // and hand `AuthProvider` a new `initialAuth` that re-runs its sign-in check.
  staleTime: Infinity,
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: 'Curve Fever Pro Tournament Hub' },
      { name: 'theme-color', content: '#0B1D2E' },
      // Phone browsers that darken pages themselves look for this tag.
      { name: 'color-scheme', content: 'dark' },
    ],
    links: [
      // Served from public/ at the site root.
      { rel: 'icon', href: '/favicon-32.png', type: 'image/png', sizes: '32x32' },
      { rel: 'icon', href: '/favicon-192.png', type: 'image/png', sizes: '192x192' },
      { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
      { rel: 'preconnect', href: 'https://fonts.googleapis.com' },
      { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossOrigin: 'anonymous' },
      {
        rel: 'stylesheet',
        href: 'https://fonts.googleapis.com/css2?family=Asap:wght@400;600;700;800&display=swap',
      },
    ],
  }),
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
});

function RootComponent() {
  const initialAuth = Route.useLoaderData();
  return (
    <RootDocument>
      <AuthProvider initialAuth={initialAuth}>
        <Outlet />
      </AuthProvider>
    </RootDocument>
  );
}

function RootDocument({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html className='min-h-full bg-background' lang='en'>
      <head>
        <HeadContent />
      </head>
      <body className='min-h-full bg-background text-foreground'>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function NotFoundComponent() {
  return (
    <main className='mx-auto max-w-3xl px-4 py-16 text-center'>
      <h1 className='text-3xl font-bold text-primary'>Page not found</h1>
      <p className='mt-3 text-muted'>The tournament hub currently exposes only the main application route.</p>
    </main>
  );
}
