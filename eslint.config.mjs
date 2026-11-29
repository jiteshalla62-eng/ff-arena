import { FlatCompat } from '@eslint/eslintrc';
import { fileURLToPath } from 'node:url';

const compat = new FlatCompat({ baseDirectory: fileURLToPath(new URL('.', import.meta.url)) });

export default [
  { ignores: ['.next/**', 'out/**'] },
  ...compat.extends('next/core-web-vitals'),
  {
    files: ['app/add-coins/page.tsx', 'app/admin/page.tsx', 'app/community/page.tsx', 'app/community/slots/page.tsx', 'app/free-slots/page.tsx'],
    rules: { '@next/next/no-html-link-for-pages': 'warn' },
  },
  {
    files: ['app/payment-info/page.tsx'],
    rules: { 'react/no-unescaped-entities': 'warn' },
  },
];
