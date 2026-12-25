import { useState } from "react";
import { account, cloud } from "./cloud";
import { Button, Field, Card, Alert } from "./ui";
export function Access() {
  const [create, set] = useState(!account),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  return (
    <div className="mx-auto max-w-md">
      <Card
        title={
          account ? "Сеанс Atlas" : create ? "Регистрация" : "Вход в Atlas"
        }
      >
        <form
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            wait(true);
            fail("");
            try {
              await cloud(
                account ? "/logout" : create ? "/register" : "/login",
                Object.fromEntries(new FormData(e.currentTarget)),
              );
              location.replace(location.pathname);
            } catch (e) {
              fail(String(e));
            } finally {
              wait(false);
            }
          }}
        >
          {!account && (
            <>
              {create && (
                <>
                  <Field
                    label="Имя"
                    name="displayName"
                    required
                    maxLength={60}
                  />
                  <Field
                    label="Тестовый номер"
                    type="tel"
                    name="phone"
                    defaultValue="+70000000000"
                    required
                  />
                  <Field
                    name="code"
                    label="Код проверки"
                    hint="Тестовый код 000000. SMS не отправляется, номер не сохраняется."
                    required
                  />
                </>
              )}
              <Field
                name="username"
                label="Логин"
                required
                pattern="[a-zA-Z0-9_]{3,32}"
                hint="Латинские буквы, цифры и _"
              />
              <Field
                name="password"
                label="Пароль"
                type="password"
                required
                minLength={8}
                autoComplete={create ? "new-password" : "current-password"}
              />
            </>
          )}
          {error && <Alert>{error}</Alert>}
          <Button loading={busy} type="submit">
            {account ? "Выйти" : create ? "Создать аккаунт" : "Войти"}
          </Button>
          {!account && (
            <button
              type="button"
              className="text-brand"
              onClick={() => {
                set(!create);
                fail("");
              }}
            >
              {create ? "Уже есть аккаунт" : "Зарегистрироваться"}
            </button>
          )}
        </form>
      </Card>
    </div>
  );
}
