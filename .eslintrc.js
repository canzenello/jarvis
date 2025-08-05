module.exports = {
  root: true,
  parser: '@typescript-eslint/parser',
  parserOptions: {
    ecmaVersion: 2020,
    sourceType: 'module',
    project: './tsconfig.json'
  },
  plugins: [
    '@typescript-eslint'
  ],
  extends: [
    'eslint:recommended',
    '@typescript-eslint/recommended',
    '@typescript-eslint/recommended-requiring-type-checking'
  ],
  rules: {
    // Code quality
    '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    '@typescript-eslint/explicit-function-return-type': 'warn',
    '@typescript-eslint/no-explicit-any': 'warn',
    '@typescript-eslint/prefer-const': 'error',
    
    // Security
    '@typescript-eslint/no-unsafe-assignment': 'warn',
    '@typescript-eslint/no-unsafe-member-access': 'warn',
    '@typescript-eslint/no-unsafe-call': 'warn',
    '@typescript-eslint/no-unsafe-return': 'warn',
    
    // Best practices
    'prefer-template': 'error',
    'no-console': 'off', // Allow console for debugging in development
    'no-debugger': 'error',
    'no-eval': 'error',
    'no-implied-eval': 'error',
    
    // VS Code extension specific
    'no-restricted-globals': ['error', 'window', 'document'], // Prevent browser globals
    
    // Allow certain patterns for VS Code extension development
    '@typescript-eslint/no-floating-promises': 'warn',
    '@typescript-eslint/no-misused-promises': 'warn'
  },
  env: {
    node: true,
    es6: true
  },
  ignorePatterns: [
    'out/**',
    'node_modules/**',
    '*.js',
    '*.d.ts'
  ]
};