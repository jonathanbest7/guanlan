import js from '@eslint/js';
import babelParser from '@babel/eslint-parser';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';

export default [
  { ignores: ['out/**', 'dist/**', 'release/**', 'node_modules/**'] },
  js.configs.recommended,
  {
    files: ['**/*.{js,mjs,ts,tsx}'],
    // ESLint 自身不认 TypeScript 语法；这里用 Babel 解析，不依赖 typescript 包的版本
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parser: babelParser,
      parserOptions: {
        requireConfigFile: false,
        babelOptions: { presets: ['@babel/preset-typescript'] },
      },
    },
    // 未定义符号与未使用变量交给 tsc 判定，ESLint 不做重复检查
    rules: { 'no-undef': 'off', 'no-unused-vars': 'off' },
  },
  {
    // .ts 里的 <类型>值 是类型断言，.tsx 里同样的写法是 JSX：只在 .tsx 上打开 JSX 语法
    files: ['**/*.tsx'],
    languageOptions: {
      parserOptions: {
        babelOptions: { presets: ['@babel/preset-typescript'], plugins: ['@babel/plugin-syntax-jsx'] },
      },
    },
  },
  {
    files: ['src/main/**', 'src/preload/**', 'tests/**', 'scripts/**', '*.mjs', 'electron.vite.config.ts'],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    files: ['src/renderer/src/**'],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
    },
  },
];
