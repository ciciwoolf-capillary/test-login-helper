/**
 * Form filler — handles DOM interaction with login forms.
 * Finds input fields, fills credentials, triggers login,
 * and automatically completes the OTP verification flow.
 */
const FormFiller = {
  SELECTORS: {
    username:
      'input[id="username"], input[name="username"], input[type="email"]',
    password:
      'input[id="login-pwd"], input[name="password"], input[type="password"]',
    submit:
      'button[id="btnLogin"], button[type="submit"], input[type="submit"], button[data-testid="login-button"]',
  },

  OTP_CODE: "987654",
  OTP_TIMEOUT: 30000, // Stop polling after 30 seconds (SMS delivery can be slow)

  /**
   * Fill login form with the given user's credentials.
   */
  fill(user) {
    const usernameEl = document.querySelector(this.SELECTORS.username);
    const passwordEl = document.querySelector(this.SELECTORS.password);

    if (!usernameEl) {
      console.warn("[LoginHelper] Username field not found");
      return false;
    }

    this._setInputValue(usernameEl, user.email);

    if (passwordEl) {
      this._setInputValue(passwordEl, user.password || "Password12345");
    }

    return true;
  },

  /**
   * Fill credentials, submit the login form, then watch for
   * the OTP flow and complete it automatically.
   */
  fillAndSubmit(user) {
    const filled = this.fill(user);
    if (!filled) return false;

    // Brief delay before clicking submit to let frameworks register input events
    setTimeout(() => {
      const submitBtn = document.querySelector(this.SELECTORS.submit);
      if (submitBtn) {
        submitBtn.click();
        // HSID now uses a two-step SPA flow: username → password on same URL.
        // Watch for the password step first; it will hand off to the OTP flow.
        this._watchForPasswordStep(user);
      } else {
        console.warn("[LoginHelper] Submit button not found");
      }
    }, 200);

    return true;
  },

  /**
   * After the username step, poll for the password form to appear in the DOM
   * (HSID swaps form#loginoptionsform → form#passwordform on the same URL).
   * Fills the password and submits, then hands off to the OTP/RBA watcher.
   */
  _watchForPasswordStep(user) {
    const interval = setInterval(() => {
      // Stop if a login error appears
      const errorDiv = document.querySelector('div[id="loginerrorsummary"]');
      if (errorDiv instanceof HTMLElement) {
        console.log("[LoginHelper] Login error detected, stopping password watch");
        clearInterval(interval);
        return;
      }

      // Stop if we've already landed on the main app
      if (this._isOnMainApp()) {
        console.log("[LoginHelper] Landed on main app, stopping password watch");
        clearInterval(interval);
        return;
      }

      // Password step detected — form#passwordform has replaced the username form
      const passwordForm = document.querySelector("form#passwordform");
      const passwordEl = document.querySelector(this.SELECTORS.password);
      if (passwordForm && passwordEl) {
        console.log("[LoginHelper] Password step detected, filling password");
        clearInterval(interval);

        this._setInputValue(passwordEl, user.password || "Password12345");

        setTimeout(() => {
          const submitBtn =
            passwordForm.querySelector(this.SELECTORS.submit) ||
            passwordForm.querySelector("button");
          if (submitBtn instanceof HTMLElement) {
            submitBtn.click();
            this._watchForOtpFlow();
          } else {
            console.warn("[LoginHelper] Password submit button not found");
          }
        }, 200);
      }
    }, 500);

    setTimeout(() => clearInterval(interval), this.OTP_TIMEOUT);
  },

  /**
   * After password submit, poll for the OTP entry page and fill the code.
   * HSID is a SPA — URL stays the same, so detect by DOM (input#otp).
   */
  _watchForOtpFlow() {
    console.log("[LoginHelper] OTP watcher started");
    let otpFilled = false;
    const interval = setInterval(() => {
      const errorDiv = document.querySelector('div[id="loginerrorsummary"]');
      if (errorDiv instanceof HTMLElement) {
        console.log("[LoginHelper] Login error detected, stopping OTP watch");
        clearInterval(interval);
        return;
      }

      if (this._isOnMainApp()) {
        console.log("[LoginHelper] Landed on main app, stopping OTP watch");
        clearInterval(interval);
        return;
      }

      // 1. RBA options page — click "Text me" to trigger SMS
      const rbaOptions = document.querySelector('[id="rbaOptions"]');
      if (rbaOptions instanceof HTMLElement) {
        const textMeBtn = rbaOptions.querySelector('button[id="btnProceed"]');
        if (textMeBtn instanceof HTMLElement) {
          console.log("[LoginHelper] RBA options page detected, clicking Text me");
          textMeBtn.click();
        }
        return;
      }

      // 2. OTP entry page
      const otpInput = document.querySelector('input[id="otp"]');
      if (otpInput instanceof HTMLInputElement && !otpFilled) {
        console.log("[LoginHelper] OTP page detected, filling code");
        otpFilled = true;
        setTimeout(() => {
          this._setInputValue(otpInput, this.OTP_CODE);
          setTimeout(() => {
            const proceedBtn = document.querySelector('button[id="btnProceed"]');
            if (proceedBtn instanceof HTMLElement) {
              proceedBtn.click();
            } else {
              console.warn("[LoginHelper] OTP Proceed button not found");
            }
          }, 300);
        }, 300);
        return;
      }

      // 3. Terms & Conditions page — check agree and continue
      const tncPage = document.querySelector('[id="termsandconditions"]');
      if (tncPage instanceof HTMLElement) {
        const termsCheckbox = tncPage.querySelector('input[id="terms"]');
        if (termsCheckbox instanceof HTMLInputElement && !termsCheckbox.checked) {
          console.log("[LoginHelper] T&C page detected, checking agree checkbox");
          termsCheckbox.click();
          return;
        }
        const continueBtn = tncPage.querySelector('button[id="btnContinue"]');
        if (continueBtn instanceof HTMLElement) {
          console.log("[LoginHelper] T&C page — clicking Continue");
          continueBtn.click();
        }
        return;
      }

      // 4. Passkey page — skip it
      const passkeyPage = document.querySelector('[id="PasskeyAuthenticationMethods"]');
      if (passkeyPage instanceof HTMLElement) {
        const skipBtn = passkeyPage.querySelector('a[id="skipPasskey"]');
        if (skipBtn instanceof HTMLElement) {
          console.log("[LoginHelper] Passkey page detected, clicking Skip for now");
          skipBtn.click();
        }
        return;
      }
    }, 1000);

    setTimeout(() => clearInterval(interval), this.OTP_TIMEOUT);
  },

  /**
   * Watch the login page's email/username field. When the user types an email,
   * show an "Auto Login" button next to the field so they can trigger the
   * full login flow (password + submit + OTP) with that email.
   */
  watchLoginField() {
    const usernameEl = document.querySelector(this.SELECTORS.username);
    if (!usernameEl) return;

    // Don't attach twice
    if (usernameEl.dataset.oeWatching) return;
    usernameEl.dataset.oeWatching = "true";

    // Create the auto-login button
    const btn = document.createElement("button");
    btn.id = "oe-auto-login-btn";
    btn.textContent = "Auto Login";
    btn.className = "oe-auto-login-btn";
    btn.style.cssText = `
      display: none;
      margin-top: 6px;
      padding: 8px 16px;
      background: #f26522;
      color: #fff;
      border: none;
      border-radius: 5px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    `;

    // Insert button after the username field's parent (or after the field itself)
    const insertTarget =
      usernameEl.closest(".form-group") || usernameEl.parentElement;
    if (insertTarget) {
      insertTarget.style.position = "relative";
      insertTarget.appendChild(btn);
    } else {
      usernameEl.insertAdjacentElement("afterend", btn);
    }

    // Show/hide button based on whether the field has an email-like value
    const updateVisibility = () => {
      const val = usernameEl.value.trim();
      btn.style.display =
        val.length > 3 && val.includes("@") ? "block" : "none";
    };

    usernameEl.addEventListener("input", updateVisibility);
    usernameEl.addEventListener("change", updateVisibility);
    // Check on initial load in case field is pre-filled
    updateVisibility();

    // Click handler — trigger full login with the typed email
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const email = usernameEl.value.trim();
      if (!email) return;

      // Store the login email so User Details can display it (cross-origin via chrome.storage)
      try {
        chrome.storage.local.set({ oe_login_email: email, oe_pending_login: Date.now() });
      } catch (_) {}

      this.fillAndSubmit({ email });
    });
  },

  /**
   * Check if we've navigated to the main application (login complete).
   */
  _isOnMainApp() {
    const url = window.location.href;
    return (
      (url.includes("optumengage.com") || url.includes("rallyengage.com")) &&
      !url.includes("identity.healthsafe-id.com")
    );
  },

  /**
   * Set an input's value and dispatch events so frameworks detect the change.
   */
  _setInputValue(el, value) {
    // Use native setter to bypass React/Angular controlled input wrappers
    const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set;
    nativeInputValueSetter.call(el, value);

    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  },
};
