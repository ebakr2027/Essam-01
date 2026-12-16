import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import LoginScreen from '../../src/components/LoginScreen.jsx'

/**
 * Component tests for the login screen.
 * Focus: the form must not submit incomplete credentials, and a valid submit
 * must hand the credentials to the parent exactly once.
 */
describe('LoginScreen', () => {
  const baseProps = {
    activeUsers: [],
    isServerOnline: true,
    connectionState: 'server_online',
    cachedOfflineSession: null,
    isLoggingIn: false,
    loginError: '',
    onLogin: vi.fn(),
    onClearError: vi.fn(),
    onSwitchToLocal: vi.fn(),
    onServerConnected: vi.fn()
  }

  const fill = (username, password) => {
    fireEvent.change(document.getElementById('tqf-username-input'), { target: { value: username } })
    fireEvent.change(document.getElementById('tqf-password-input'), { target: { value: password } })
  }

  it('renders the login form with username and password fields', () => {
    render(<LoginScreen {...baseProps} />)
    expect(document.getElementById('tqf-username-input')).toBeInTheDocument()
    expect(document.getElementById('tqf-password-input')).toBeInTheDocument()
    expect(document.querySelector('form.tqf-login-form')).toBeInTheDocument()
  })

  it('does not call onLogin when the password is empty', () => {
    const onLogin = vi.fn()
    render(<LoginScreen {...baseProps} onLogin={onLogin} />)

    fill('admin', '')
    fireEvent.submit(document.querySelector('form.tqf-login-form'))

    expect(onLogin).not.toHaveBeenCalled()
  })

  it('does not call onLogin when the username is empty', () => {
    const onLogin = vi.fn()
    render(<LoginScreen {...baseProps} onLogin={onLogin} />)

    fill('', 'secret-password')
    fireEvent.submit(document.querySelector('form.tqf-login-form'))

    expect(onLogin).not.toHaveBeenCalled()
  })

  it('submits trimmed credentials to the parent', () => {
    const onLogin = vi.fn()
    render(<LoginScreen {...baseProps} onLogin={onLogin} />)

    fill('  admin  ', 'secret-password')
    fireEvent.submit(document.querySelector('form.tqf-login-form'))

    expect(onLogin).toHaveBeenCalledTimes(1)
    expect(onLogin).toHaveBeenCalledWith(
      expect.objectContaining({ username: 'admin', password: 'secret-password' })
    )
  })

  it('shows the error message passed by the parent', () => {
    render(<LoginScreen {...baseProps} loginError="بيانات الدخول غير صحيحة" />)
    expect(screen.getByText('بيانات الدخول غير صحيحة')).toBeInTheDocument()
  })
})
