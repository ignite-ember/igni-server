import { useMutation } from '@tanstack/react-query'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import type { SignInResponse } from '../types'
import { CodeStep } from './CodeStep'

/** The code half of signing in with a one-time code, posted to `/sign-in-with-code`. */
export function SignInCodeVerifyForm({
  email,
  resending,
  onSignedIn,
  onRefused,
}: {
  email: string
  /** A fresh code is on its way, so the one typed here is about to be stale. */
  resending: boolean
  onSignedIn: (token: string, passwordChangeRequired: boolean) => void
  onRefused: (message: string) => void
}) {
  const verify = useMutation({
    mutationFn: (code: string) => client.post<SignInResponse>('/sign-in-with-code', { email, code }),
    onSuccess: (response) => onSignedIn(response.data.access_token, response.data.password_change_required === true),
    onError: (err) => onRefused(refusalOf(err, 'Invalid code')),
  })

  return <CodeStep label="Verification code" submitLabel="Verify" busy={verify.isPending || resending} onCode={(code) => verify.mutate(code)} />
}
