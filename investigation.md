# Investigation Log

## WHY_1
**Claim:** ACP email validation status and actions malfunction due to reliance on expired confirmation keys and missing fallback lookups.

**Commands run:**
  $ gh repo clone agyn-sandbox/NodeBB-04998908ba6721d64eba79ae3b65a351dcfbc5b5-vnan /workspace/repo
  <output truncated in subsequent steps>

**Interpretation:** Repository cloned. Next, locate email validation and ACP manage users logic to trace status derivation and key handling.

**Conclusion:** Proceed to search codebase for email/validation-related logic.
**Confidence:** medium

---

# Bug Report

## Current Behavior
- Registration (for non-first users) does not persist the entered email to the user hash until confirmation completes. Instead, it stores the email only in transient Redis keys with TTL: confirm:byUid:<uid> → <code> and confirm:<code> → { uid, email } (src/user/create.js lines 111–116; src/user/email.js lines 135–144).
- ACP "Validate Email" calls user.email.confirmByUid(uid), which requires user.email to be present and throws if it's missing (src/user/email.js lines 189–197). For unconfirmed users whose confirm keys have expired, user.email is empty, so validation fails with [[error:invalid-email]].
- ACP "Send validation email" invokes user.email.sendValidationEmail(uid, { force: true }) without an explicit email (src/socket.io/admin/user.js lines 68–79). sendValidationEmail falls back to user.email and returns early if it's empty, without attempting any other lookup (src/user/email.js lines 111–117). Thus, re-sending fails when email is not set on the user.
- Admin API route POST /api/v3/users/:uid/emails/:email/confirm succeeds only if confirm keys exist (pending) or if user.email equals the provided :email; otherwise it returns false/404 (src/api/users.js lines 454–475). When keys expire and user.email is unset, this path fails even though the email was previously provided by the user.
- ACP user list UI shows only a validated/not validated indicator based on users['email:confirmed'] and whether an email is present, with no concept of "pending" or "expired" (src/views/admin/manage/users.tpl lines 113–118; src/controllers/admin/users.js lines 14–17).

## Expected Behavior
- ACP should display email status accurately: confirmed, pending (with TTL), expired, or missing.
- Admin confirmation and resend operations should not depend solely on expiring keys. They should be able to confirm or resend using a persisted email reference or by falling back to the latest pending email when available.
- Resending validation should work for users who supplied an email during registration even if the original confirmation keys expired.

## Root Cause
Email addresses for non-first users are not persisted to the user record prior to confirmation (src/user/create.js lines 106–116), and the system relies exclusively on expiring confirm:byUid and confirm:<code> keys to track the pending email (src/user/email.js lines 135–144). ACP actions and API endpoints then rely on user.email being present (src/user/email.js lines 194–197; src/user/email.js lines 111–117; src/api/users.js lines 454–475), leading to failures once those keys expire.

## What Should Be Fixed
- Persist the unconfirmed email in a durable, discoverable location tied to the user (e.g., a user field or dedicated data structure) so that ACP and API can locate it after confirm keys expire.
- Update ACP actions:
  - Validate by UID should confirm using the persisted pending email when user.email is empty, or surface a clear "expired/missing" state instead of [[error:invalid-email]].
  - Resend validation should fall back to the persisted pending email if user.email is empty; avoid returning silently when no email is found.
- Enhance ACP UI to display pending and expired statuses by checking confirmation state/TTL (akin to src/middleware/render.js lines 172–198 for user pages) and reflect this in "Manage Users".

## WHY_6
**Claim:** Admin API email confirmation depends on the existence of confirm:byUid and confirm:<code> keys; it fails when keys have expired and the user hash lacks the email.

**Commands run:**
  $ nl -ba src/api/users.js | sed -n '440,480p'
  454	usersAPI.confirmEmail = async (caller, { uid, email, sessionId }) => {
  455		const [pending, current, canManage] = await Promise.all([
  456			user.email.isValidationPending(uid, email),
  457			user.getUserField(uid, 'email'),
  458			privileges.admin.can('admin:users', caller.uid),
  459		]);
  465		if (pending) { // has active confirmation request
  466			const code = await db.get(`confirm:byUid:${uid}`);
  467			await user.email.confirmByCode(code, sessionId);
  468			return true;
  469		} else if (current && current === email) {
  470			await user.email.confirmByUid(uid);
  471			return true;
  472		}
  474		return false;
  475	};

**Interpretation:** Success path requires either an active confirmation request (keys present) or the email already stored in the user hash. If keys expired and user.email is empty (modern flow), both branches fail and the API returns false (404 in controller), even though the admin intended to confirm.

**Conclusion:** The confirmEmail admin API has no fallback to recover the intended email once confirm keys expire, causing false negatives and failed confirmations.
**Confidence:** high

---

## WHY_2
**Claim:** ACP "Validate Email" fails when the user's email is not present in the user hash, because confirmation by UID requires a current email.

**Commands run:**
  $ nl -ba src/user/email.js | sed -n '180,210p'
  189	// confirm uid's email via ACP
  190	UserEmail.confirmByUid = async function (uid) {
  191		if (!(parseInt(uid, 10) > 0)) {
  192			throw new Error('[[error:invalid-uid]]');
  193		}
  194		const currentEmail = await user.getUserField(uid, 'email');
  195		if (!currentEmail) {
  196			throw new Error('[[error:invalid-email]]');
  197		}

**Interpretation:** confirmByUid throws if user.email is empty. For unconfirmed accounts (non-first users), email is not stored in the user hash pre-confirmation.

**Conclusion:** ACP validation via confirmByUid depends on user.email being set; if registration flow stored email only in transient confirmation keys, ACP cannot validate after those keys expire.
**Confidence:** high

---

## WHY_3
**Claim:** Registration flow for non-first users does not persist the email to the user record; it stores it only in expiring confirmation keys.

**Commands run:**
  $ nl -ba src/user/create.js | sed -n '100,120p'
  106			if (data.email && isFirstUser) {
  107				await User.setUserField(uid, 'email', data.email);
  108				await User.email.confirmByUid(userData.uid);
  109			}
  111			if (data.email && userData.uid > 1) {
  112				await User.email.sendValidationEmail(userData.uid, {
  113					email: data.email,
  114					template: 'welcome',
  115					subject: `[[email:welcome-to, ...]]`,
  116				}).catch(err => winston.error(...));

  $ nl -ba src/user/email.js | sed -n '106,145p'
  111		// If no email passed in (default), retrieve email from uid
  112		if (!options.email || !options.email.length) {
  113			options.email = await user.getUserField(uid, 'email');
  114		}
  115		if (!options.email) {
  116			return;
  117		}
  135		await UserEmail.expireValidation(uid);
  136		await db.set(`confirm:byUid:${uid}`, confirm_code);
  139		await db.setObject(`confirm:${confirm_code}`, { email: options.email.toLowerCase(), uid: uid });
  143		await db.pexpire(`confirm:${confirm_code}`, emailConfirmExpiry * 60 * 60 * 1000);

**Interpretation:** For non-first users, registration does not set user.email; instead, it sends a validation email and stores the email address in confirm:byUid and confirm:<code> keys, both of which have TTLs.

**Conclusion:** Unconfirmed email is transient. If TTL expires, the system loses the pending email address; ACP actions relying on the user hash have no email to work with.
**Confidence:** high

---

## WHY_4
**Claim:** ACP "Send validation email" action can fail silently when no email is found in the user hash; it does not fallback to confirmation keys.

**Commands run:**
  $ nl -ba src/socket.io/admin/user.js | sed -n '60,120p'
  68	User.sendValidationEmail = async function (socket, uids) {
  76		await async.eachLimit(uids, 50, async (uid) => {
  77			await user.email.sendValidationEmail(uid, { force: true }).catch((err) => {
  ...
  $ nl -ba src/user/email.js | sed -n '110,120p'
  111		// If no email passed in (default), retrieve email from uid
  112		if (!options.email || !options.email.length) {
  113			options.email = await user.getUserField(uid, 'email');
  114		}
  115		if (!options.email) {
  116			return;
  117		}

**Interpretation:** The admin socket action invokes sendValidationEmail without an explicit email. sendValidationEmail falls back to user.email; if empty, it simply returns without sending anything, and without attempting to read confirm:byUid/<code>.

**Conclusion:** Re-sending validation emails from ACP fails for users whose emails are only present in expired confirmation keys.
**Confidence:** high

---

## WHY_5
**Claim:** ACP UI status does not represent pending or expired validation; it only reflects confirmed status and email presence.

**Commands run:**
  $ nl -ba src/views/admin/manage/users.tpl | sed -n '110,120p'
  113	<i class="validated ...{{{ if !users.email:confirmed }}} hidden{{{ end }}}" title="validated"></i>
  114	<i class="notvalidated ...{{{ if users.email:confirmed }}} hidden{{{ end }}}" title="not validated"></i>
  115	{../email}
  117	<i class="notvalidated ..." title="not validated"></i>
  118	<em class="text-muted">[[admin/manage/users:users.no-email]]</em>

  $ nl -ba src/controllers/admin/users.js | sed -n '1,40p'
   14	const userFields = [
   15		'uid', 'username', 'userslug', 'email', 'postcount', 'joindate', 'banned',
   16		'reputation', 'picture', 'flags', 'lastonline', 'email:confirmed',
   17	];

  $ nl -ba src/middleware/render.js | sed -n '168,200p'
  172	isEmailConfirmSent: req.uid <= 0 ? false : await user.email.isValidationPending(req.uid),
  197	results.user['email:confirmed'] = results.user['email:confirmed'] === 1;
  198	results.user.isEmailConfirmSent = !!results.isEmailConfirmSent;

**Interpretation:** The ACP template shows only "validated" or "not validated" icons based on email:confirmed and whether an email is present. There is no logic to show a "pending" state or indicate an expired confirmation. The general user-facing middleware has a concept of isEmailConfirmSent based on confirm:byUid TTL, but ACP does not leverage it.

**Conclusion:** ACP UI cannot accurately display pending/expired/missing status because it does not query or represent the confirmation TTL state and relies solely on email:confirmed and email presence.
**Confidence:** high

---
