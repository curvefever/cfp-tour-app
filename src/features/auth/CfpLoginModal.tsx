import { useEffect, useRef, useState, type FormEvent } from "react";
import { Alert, Button, Field, Input, Modal, ModalActions } from "../../components/ui";
import { useCloseOnBack } from "../../components/ui/useCloseOnBack";
import { useAuth } from "./AuthProvider";

export function CfpLoginModal({
  open,
  onCancel,
  onSignedIn,
}: {
  open: boolean;
  onCancel(): void;
  onSignedIn(): void;
}) {
  if (!open) return null;
  return <LoginDialog onCancel={onCancel} onSignedIn={onSignedIn} />;
}

/** The dialog itself, mounted only while it is open: Back closes it, unless a sign-in is being sent. */
function LoginDialog({ onCancel, onSignedIn }: { onCancel(): void; onSignedIn(): void }) {
  const auth = useAuth();
  const emailInput = useRef<HTMLInputElement>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const submitting = auth.status === "submitting";
  useCloseOnBack(() => {
    if (!submitting) onCancel();
  });

  useEffect(() => {
    auth.clearError();
    setPassword("");
    queueMicrotask(() => emailInput.current?.focus());
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `auth` is a new object on every render; the form resets only when the modal opens.
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await auth.login(email.trim(), password)) onSignedIn();
    else setPassword("");
  }

  return (
    <Modal title="Sign in with CFP" titleId="admin-dialog-title">
      <form onSubmit={(event) => void submit(event)}>
        {auth.sessionExpired ? (
          <p className="mb-4 text-sm font-bold leading-relaxed">
            Your CFP session has expired. Sign in again to keep editing: your changes are kept.
          </p>
        ) : null}
        <p className="mb-4 text-sm leading-relaxed text-muted">
          Tournament Hub administration is available to CFP tour hosts, moderators, developers, and administrators.
        </p>
        <Field htmlFor="cfp-email" label="Email">
          <Input
            ref={emailInput}
            id="cfp-email"
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && !submitting) onCancel();
            }}
          />
        </Field>
        <Field htmlFor="cfp-password" label="Password">
          <Input
            id="cfp-password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && !submitting) onCancel();
            }}
          />
        </Field>
        {auth.error ? <Alert tone="danger">{auth.error}</Alert> : null}
        <ModalActions>
          <Button variant="primary" type="submit" disabled={submitting}>
            {submitting ? "Signing in…" : "Sign in"}
          </Button>
          <Button disabled={submitting} onClick={onCancel}>Cancel</Button>
        </ModalActions>
      </form>
    </Modal>
  );
}
