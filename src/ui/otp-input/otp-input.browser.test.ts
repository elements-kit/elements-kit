import { afterEach, describe, expect, it } from "vitest";
import { renderEffect, flush, signal } from "@/signals/index.ts";
import "./otp-input.ts";
import type { XOtpInput } from "./otp-input.ts";

// Form participation needs a real browser. Nothing here flushes on purpose:
// a form reads its controls right after a write.

afterEach(() => {
  document.body.innerHTML = "";
});

function setup() {
  document.body.innerHTML = `<form><x-otp-input name="code" required></x-otp-input></form>`;
  const form = document.querySelector("form")!;
  const otp = document.querySelector<XOtpInput>("x-otp-input")!;
  return { form, otp, code: () => new FormData(form).get("code") };
}

describe("x-otp-input: the form right after a write", () => {
  it("has an empty value at first", () => {
    expect(setup().code()).toBe("");
  });

  it("submits the new value", async () => {
    const { form, otp, code } = setup();
    await 0;
    let sent: unknown = "blocked";
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      sent = code();
    });
    otp.value = "123456";
    form.requestSubmit();
    expect(sent).toBe("123456");
  });

  it("is empty after a reset", () => {
    const { form, otp, code } = setup();
    otp.value = "123456";
    form.reset();
    expect(code()).toBe("");
  });

  it("follows `required` and `maxLength`", () => {
    const { form, otp } = setup();
    expect(form.checkValidity()).toBe(false);
    otp.required = false;
    expect(form.checkValidity()).toBe(true);
    otp.value = "1234";
    expect(form.checkValidity()).toBe(false);
    otp.maxLength = 4;
    expect(form.checkValidity()).toBe(true);
  });

  it("is up to date when an effect writes, and the write tracks nothing", () => {
    const { otp, code } = setup();
    const sms = signal("");
    const seen: unknown[] = [];
    const stop = renderEffect(() => {
      otp.value = sms();
      seen.push(code());
    });
    sms("654321");
    flush();
    otp.required = false;
    flush();
    stop();
    expect(seen).toEqual(["", "654321"]);
  });
});
