import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ErrorBoundary from '../components/common/ErrorBoundary';
import Login from '../components/Login';
import ForgotPasswordPage from '../pages/ForgotPasswordPage';

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    login: vi.fn(),
    register: vi.fn(),
    user: { _id: 'stu1', fullName: 'Test Student', accountRole: 'STUDENT' },
    isStudent: true,
    isCompany: false,
    isAdmin: false,
  }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Frontend critical components', () => {
  it('ErrorBoundary catches render errors and shows recovery UI', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    function BrokenChild() {
      throw new Error('Boom render');
    }
    render(
      <ErrorBoundary>
        <BrokenChild />
      </ErrorBoundary>
    );
    expect(screen.getByText(/Component Error/i)).toBeTruthy();
    expect(screen.getByText(/Boom render/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Retry/i })).toBeTruthy();
    spy.mockRestore();
  });

  it('Login renders unified sign-in form with link to forgot password and registration', () => {
    render(
      <MemoryRouter initialEntries={['/login']}>
        <Login />
      </MemoryRouter>
    );
    expect(screen.getByRole('heading', { name: /Welcome Back/i })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Forgot password/i })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Register here/i })).toBeTruthy();
  });

  it('ForgotPasswordPage renders reset token request form', () => {
    render(
      <MemoryRouter initialEntries={['/forgot-password']}>
        <ForgotPasswordPage />
      </MemoryRouter>
    );
    expect(screen.getByRole('button', { name: /Request Reset Link/i })).toBeTruthy();
  });
});
