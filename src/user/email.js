
'use strict';

const nconf = require('nconf');
const winston = require('winston');

const user = require('./index');
const utils = require('../utils');
const plugins = require('../plugins');
const db = require('../database');
const meta = require('../meta');
const emailer = require('../emailer');
const groups = require('../groups');
const events = require('../events');

const UserEmail = module.exports;

function normalizeEmail(email) {
	return email ? email.toLowerCase() : '';
}

function getValidationStatusFromData(userData) {
	if (!userData) {
		return {
			status: 'missing',
			displayEmail: '',
			pendingEmail: '',
			expiresAt: 0,
		};
	}

	const email = userData.email || '';
	const confirmed = parseInt(userData['email:confirmed'], 10) === 1;
	const pendingEmail = userData['email:pending'] || '';
	const pendingExpires = parseInt(userData['email:pending:expires'], 10) || 0;
	const hasPending = !!pendingEmail;

	if (confirmed) {
		return {
			status: 'validated',
			displayEmail: email,
			pendingEmail: hasPending ? pendingEmail : '',
			expiresAt: hasPending ? pendingExpires : 0,
		};
	}

	if (hasPending) {
		const expired = pendingExpires > 0 && pendingExpires <= Date.now();
		return {
			status: expired ? 'expired' : 'pending',
			displayEmail: pendingEmail,
			pendingEmail: pendingEmail,
			expiresAt: pendingExpires,
		};
	}

	if (email) {
		return {
			status: 'missing',
			displayEmail: email,
			pendingEmail: '',
			expiresAt: 0,
		};
	}

	return {
		status: 'missing',
		displayEmail: '',
		pendingEmail: '',
		expiresAt: 0,
	};
}

UserEmail.exists = async function (email) {
	const uid = await user.getUidByEmail(email.toLowerCase());
	return !!uid;
};

UserEmail.available = async function (email) {
	const exists = await db.isSortedSetMember('email:uid', email.toLowerCase());
	return !exists;
};

UserEmail.remove = async function (uid, sessionId) {
	const email = await user.getUserField(uid, 'email');
	if (!email) {
		return;
	}

	await Promise.all([
		user.setUserFields(uid, {
			email: '',
			'email:confirmed': 0,
		}),
		db.sortedSetRemove('email:uid', email.toLowerCase()),
		db.sortedSetRemove('email:sorted', `${email.toLowerCase()}:${uid}`),
		UserEmail.clearPending(uid),
		user.email.expireValidation(uid),
		sessionId ? user.auth.revokeAllSessions(uid, sessionId) : Promise.resolve(),
		events.log({ type: 'email-change', email, newEmail: '' }),
	]);
};

UserEmail.setPending = async (uid, email) => {
	if (!email) {
		throw new Error('[[error:invalid-email]]');
	}

	const sentAt = Date.now();
	const expiryMs = meta.config.emailConfirmExpiry * 60 * 60 * 1000;
	const expiresAt = expiryMs ? sentAt + expiryMs : 0;
	const pendingEmail = normalizeEmail(email);

	await user.setUserFields(uid, {
		'email:pending': pendingEmail,
		'email:pending:sent': sentAt,
		'email:pending:expires': expiresAt,
	});

	return {
		email: pendingEmail,
		sent: sentAt,
		expiresAt,
	};
};

UserEmail.clearPending = async (uid) => {
	await user.setUserFields(uid, {
		'email:pending': '',
		'email:pending:sent': 0,
		'email:pending:expires': 0,
	});
};

UserEmail.getPending = async (uid) => {
	const pending = await user.getUserFields(uid, ['email:pending', 'email:pending:sent', 'email:pending:expires']);
	if (!pending || !pending['email:pending']) {
		return null;
	}

	return {
		email: normalizeEmail(pending['email:pending']),
		sent: parseInt(pending['email:pending:sent'], 10) || 0,
		expiresAt: parseInt(pending['email:pending:expires'], 10) || 0,
	};
};

UserEmail.getValidationStatus = async (uid, userData) => {
	const data = userData || await user.getUserFields(uid, [
		'email',
		'email:confirmed',
		'email:pending',
		'email:pending:expires',
	]);

	return getValidationStatusFromData(data);
};

UserEmail.confirmByUidAndEmail = async (uid, email, sessionId) => {
	if (!(parseInt(uid, 10) > 0)) {
		throw new Error('[[error:invalid-uid]]');
	}
	if (!email) {
		throw new Error('[[error:invalid-email]]');
	}

	const confirmedEmail = normalizeEmail(email);

	const oldUid = await db.sortedSetScore('email:uid', confirmedEmail);
	if (oldUid) {
		await UserEmail.remove(oldUid, sessionId);
	}

	const oldEmail = await user.getUserField(uid, 'email');
	if (oldEmail && normalizeEmail(oldEmail) !== confirmedEmail) {
		await UserEmail.remove(uid, sessionId);
	} else if (oldEmail) {
		await user.auth.revokeAllSessions(uid, sessionId);
	}

	await user.setUserField(uid, 'email', confirmedEmail);
	await Promise.all([
		UserEmail.confirmByUid(uid),
		events.log({ type: 'email-change', oldEmail, newEmail: confirmedEmail }),
	]);
};

UserEmail.isValidationPending = async (uid, email) => {
	const normalizedEmail = email ? normalizeEmail(email) : '';
	const pending = await UserEmail.getPending(uid);
	if (pending && pending.email) {
		if (normalizedEmail && pending.email !== normalizedEmail) {
			return false;
		}
		if (pending.expiresAt > 0 && pending.expiresAt <= Date.now()) {
			return false;
		}
		return true;
	}

	const code = await db.get(`confirm:byUid:${uid}`);
	if (!code) {
		return false;
	}
	if (normalizedEmail) {
		const confirmObj = await db.getObject(`confirm:${code}`);
		return !!(confirmObj && normalizedEmail === confirmObj.email);
	}

	return true;
};

UserEmail.getValidationExpiry = async (uid) => {
	const pending = await UserEmail.getPending(uid);
	if (pending && pending.email) {
		if (pending.expiresAt === 0) {
			return 0;
		}
		const remaining = pending.expiresAt - Date.now();
		return remaining > 0 ? remaining : null;
	}

	const code = await db.get(`confirm:byUid:${uid}`);
	if (!code) {
		return null;
	}

	return db.pttl(`confirm:byUid:${uid}`);
};

UserEmail.expireValidation = async (uid) => {
	const code = await db.get(`confirm:byUid:${uid}`);
	await Promise.all([
		db.deleteAll([
			`confirm:byUid:${uid}`,
			`confirm:${code}`,
		]),
		UserEmail.clearPending(uid),
	]);
};

UserEmail.canSendValidation = async (uid, email) => {
	const normalizedEmail = email ? normalizeEmail(email) : '';
	const pending = await UserEmail.getPending(uid);
	if (pending && pending.email) {
		if (normalizedEmail && pending.email !== normalizedEmail) {
			return true;
		}
		if (pending.expiresAt > 0 && pending.expiresAt <= Date.now()) {
			return true;
		}
		const interval = meta.config.emailConfirmInterval * 60 * 1000;
		if (!pending.sent) {
			return true;
		}
		return Date.now() - pending.sent >= interval;
	}

	const code = await db.get(`confirm:byUid:${uid}`);
	if (!code) {
		return true;
	}

	if (normalizedEmail) {
		const confirmObj = await db.getObject(`confirm:${code}`);
		if (!confirmObj || confirmObj.email !== normalizedEmail) {
			return true;
		}
	}

	const max = meta.config.emailConfirmExpiry * 60 * 60 * 1000;
	if (!max) {
		return true;
	}

	const ttl = await db.pttl(`confirm:byUid:${uid}`);
	const interval = meta.config.emailConfirmInterval * 60 * 1000;
	return ttl + interval < max;
};

UserEmail.sendValidationEmail = async function (uid, options) {
	/*
	 * Options:
	 * - email, overrides email retrieval
	 * - force, sends email even if it is too soon to send another
	 * - template, changes the template used for email sending
	 */

	if (meta.config.sendValidationEmail !== 1) {
		winston.verbose(`[user/email] Validation email for uid ${uid} not sent due to config settings`);
		return;
	}

	options = options || {};

	// Fallback behaviour (email passed in as second argument)
	if (typeof options === 'string') {
		options = {
			email: options,
		};
	}

	const { emailConfirmInterval, emailConfirmExpiry } = meta.config;
	const pending = !options.email ? await UserEmail.getPending(uid) : null;

	// If no email passed in (default), retrieve email from pending or uid
	if (!options.email || !options.email.length) {
		if (pending && pending.email) {
			options.email = pending.email;
		} else {
			options.email = await user.getUserField(uid, 'email');
		}
	}
	if (!options.email) {
		return;
	}

	options.email = normalizeEmail(options.email);

	if (!options.force && !await UserEmail.canSendValidation(uid, options.email)) {
		throw new Error(`[[error:confirm-email-already-sent, ${emailConfirmInterval}]]`);
	}

	const confirm_code = utils.generateUUID();
	const confirm_link = `${nconf.get('url')}/confirm/${confirm_code}`;

	const username = await user.getUserField(uid, 'username');
	const data = await plugins.hooks.fire('filter:user.verify', {
		uid,
		username,
		confirm_link,
		confirm_code: await plugins.hooks.fire('filter:user.verify.code', confirm_code),
		email: options.email,

		subject: options.subject || '[[email:email.verify-your-email.subject]]',
		template: options.template || 'verify-email',
	});

	await UserEmail.expireValidation(uid);
	await UserEmail.setPending(uid, options.email);
	await db.set(`confirm:byUid:${uid}`, confirm_code);
	if (emailConfirmExpiry) {
		await db.pexpire(`confirm:byUid:${uid}`, emailConfirmExpiry * 60 * 60 * 1000);
	}

	await db.setObject(`confirm:${confirm_code}`, {
		email: options.email,
		uid: uid,
	});
	if (emailConfirmExpiry) {
		await db.pexpire(`confirm:${confirm_code}`, emailConfirmExpiry * 60 * 60 * 1000);
	}

	winston.verbose(`[user/email] Validation email for uid ${uid} sent to ${options.email}`);
	events.log({
		type: 'email-confirmation-sent',
		uid,
		confirm_code,
		...options,
	});

	if (plugins.hooks.hasListeners('action:user.verify')) {
		plugins.hooks.fire('action:user.verify', { uid: uid, data: data });
	} else {
		await emailer.send(data.template, uid, data);
	}
	return confirm_code;
};

// confirm email by code sent by confirmation email
UserEmail.confirmByCode = async function (code, sessionId) {
	const confirmObj = await db.getObject(`confirm:${code}`);
	if (!confirmObj || !confirmObj.uid || !confirmObj.email) {
		throw new Error('[[error:invalid-data]]');
	}

	// If another uid has the same email, remove it
	const oldUid = await db.sortedSetScore('email:uid', confirmObj.email.toLowerCase());
	if (oldUid) {
		await UserEmail.remove(oldUid, sessionId);
	}

	const oldEmail = await user.getUserField(confirmObj.uid, 'email');
	if (oldEmail && confirmObj.email !== oldEmail) {
		await UserEmail.remove(confirmObj.uid, sessionId);
	} else {
		await user.auth.revokeAllSessions(confirmObj.uid, sessionId);
	}

	await user.setUserField(confirmObj.uid, 'email', confirmObj.email);
	await Promise.all([
		UserEmail.confirmByUid(confirmObj.uid),
		db.delete(`confirm:${code}`),
		events.log({ type: 'email-change', oldEmail, newEmail: confirmObj.email }),
	]);
};

// confirm uid's email via ACP
UserEmail.confirmByUid = async function (uid) {
	if (!(parseInt(uid, 10) > 0)) {
		throw new Error('[[error:invalid-uid]]');
	}
	const currentEmail = await user.getUserField(uid, 'email');
	if (!currentEmail) {
		throw new Error('[[error:invalid-email]]');
	}

	// If another uid has the same email throw error
	const oldUid = await db.sortedSetScore('email:uid', currentEmail.toLowerCase());
	if (oldUid && oldUid !== parseInt(uid, 10)) {
		throw new Error('[[error:email-taken]]');
	}

	const confirmedEmails = await db.getSortedSetRangeByScore(`email:uid`, 0, -1, uid, uid);
	if (confirmedEmails.length) {
		// remove old email of user by uid
		await db.sortedSetsRemoveRangeByScore([`email:uid`], uid, uid);
		await db.sortedSetRemoveBulk(
			confirmedEmails.map(email => [`email:sorted`, `${email.toLowerCase()}:${uid}`])
		);
	}
	await Promise.all([
		db.sortedSetAddBulk([
			['email:uid', uid, currentEmail.toLowerCase()],
			['email:sorted', 0, `${currentEmail.toLowerCase()}:${uid}`],
			[`user:${uid}:emails`, Date.now(), `${currentEmail}:${Date.now()}`],
		]),
		user.setUserField(uid, 'email:confirmed', 1),
		groups.join('verified-users', uid),
		groups.leave('unverified-users', uid),
		UserEmail.clearPending(uid),
		user.email.expireValidation(uid),
		user.reset.cleanByUid(uid),
	]);
	await plugins.hooks.fire('action:user.email.confirmed', { uid: uid, email: currentEmail });
};
