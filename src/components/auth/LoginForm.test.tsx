import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { LoginForm } from "./LoginForm";

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});

function LoginAfterError() {
  const [email, setEmail] = useState("doris@example.com");
  const [password, setPassword] = useState("");
  const [showPwd, setShowPwd] = useState(false);
  const [remember, setRemember] = useState(true);
  return (
    <LoginForm
      email={email}
      setEmail={setEmail}
      password={password}
      setPassword={setPassword}
      showPwd={showPwd}
      setShowPwd={setShowPwd}
      submitting={false}
      error="Identifiants incorrects"
      idleTimeout={false}
      onSubmit={(event) => event.preventDefault()}
      remember={remember}
      setRemember={setRemember}
      authReady
    />
  );
}

describe("LoginForm — nouvelle saisie après une erreur", () => {
  it("garde le focus dans le mot de passe pendant plusieurs frappes", () => {
    render(<LoginAfterError />);
    const alert = screen.getByRole("alert");
    const password = screen.getByTestId("login-password-input");
    expect(alert).toHaveFocus();

    password.focus();
    fireEvent.change(password, { target: { value: "a" } });
    expect(password).toHaveFocus();
    expect(password).toHaveValue("a");

    fireEvent.change(password, { target: { value: "ab" } });
    fireEvent.change(password, { target: { value: "abc" } });
    expect(password).toHaveFocus();
    expect(password).toHaveValue("abc");
  });
});
