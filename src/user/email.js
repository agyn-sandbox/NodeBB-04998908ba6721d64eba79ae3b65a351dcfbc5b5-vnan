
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
	if (typeof email !== 'string') {
		return null;
	}

	const normalizedEmail = email.trim().toLowerCase();
	return normalizedEmail || null;
}

// Entries in user:<uid>:emails are stored as <email>:<timestamp>
function parseEmailHistoryEntry(entry) {
	if (typeof entry !== 'string') {
		return null;
	}

	const separatorIndex = entry.lastIndexOf(':');
	if (separatorIndex === -1) {
		return null;
	}

	return normalizeEmail(entry.slice(0, separatorIndex));
}

async function getPendingValidation(uid) {
	const code = await db.get(`confirm:byUid:${uid}`);
	if (!code) {
		return null;
	}

	const confirmObj = await db.getObject(`confirm:${code}`);
	const email = normalizeEmail(confirmObj && confirmObj.email);
	if (!email) {
		return null;
	}

	return {
		code,
		email,
	};
}

async function getLatestHistoricEmail(uid) {
	const [entry] = await db.getSortedSetRevRange(`user:${uid}:emails`, 0, 0);
	if (!entry) {
		return null;
	}

	return parseEmailHistoryEntry(entry);
}

UserEmail.exists = async function (email) {
	const uid = await user.getUidByEmail(email.toLowerCase());
	return !!uid;
};

/**
 * Resolves an email for a uid using this precedence:
 * 1) current value in user hash
 * 2) pending confirmation object
 * 3) confirmed email index (email:uid)
 * 4) latest email history entry
 */
UserEmail.resolveByUid = async function (uid) {
	const currentEmail = normalizeEmail(await user.getUserField(uid, 'email'));
	if (currentEmail) {
		return currentEmail;
	}

	const pending = await getPendingValidation(uid);
	if (pending) {
		return pending.email;
	}

	const confirmedEmails = await db.getSortedSetRangeByScore('email:uid', 0, -1, uid, uid);
	if (confirmedEmails.length) {
		const confirmedEmail = confirmedEmails.map(normalizeEmail).find(Boolean);
		if (confirmedEmail) {
			return confirmedEmail;
		}
	}

	return await getLatestHistoricEmail(uid);
};

UserEmail.available = async function (email) {
	const exists = await db.isSortedSetMember('email:uid', email.toLowerCase());
	return !exists;
};

UserEmail.remove = async function (uid, sessionId) {
	const email = normalizeEmail(await user.getUserField(uid, 'email'));
	if (!email) {
		return;
	}

	await Promise.all([
		user.setUserFields(uid, {
			email: '',
			'email:confirmed': 0,
		}),
		db.sortedSetRemove('email:uid', email),
		db.sortedSetRemove('email:sorted', `${email}:${uid}`),
		user.email.expireValidation(uid),
		sessionId ? user.auth.revokeAllSessions(uid, sessionId) : Promise.resolve(),
		events.log({ type: 'email-change', email, newEmail: '' }),
	]);
};

UserEmail.isValidationPending = async (uid, email) => {
	const pending = await getPendingValidation(uid);
	if (!pending) {
		return false;
	}

	if (typeof email !== 'undefined') {
		const normalizedEmail = normalizeEmail(email);
		if (!normalizedEmail) {
			throw new Error('[[error:invalid-email]]');
		}

		return normalizedEmail === pending.email;
	}

	return true;
};

UserEmail.getValidationExpiry = async (uid) => {
	const pending = await UserEmail.isValidationPending(uid);
	return pending ? db.pttl(`confirm:byUid:${uid}`) : null;
};

UserEmail.expireValidation = async (uid) => {
	const code = await db.get(`confirm:byUid:${uid}`);
	await db.deleteAll([
		`confirm:byUid:${uid}`,
		`confirm:${code}`,
	]);
};

UserEmail.canSendValidation = async (uid, email) => {
	const pending = await UserEmail.isValidationPending(uid, email);
	if (!pending) {
		return true;
	}

	const ttl = await UserEmail.getValidationExpiry(uid);
	const max = meta.config.emailConfirmExpiry * 60 * 60 * 1000;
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

	const confirm_code = utils.generateUUID();
	const confirm_link = `${nconf.get('url')}/confirm/${confirm_code}`;

	const { emailConfirmInterval, emailConfirmExpiry } = meta.config;

	// If no email passed in (default), retrieve email from uid
	if (!options.email || !options.email.length) {
		options.email = await UserEmail.resolveByUid(uid);
	}
	options.email = normalizeEmail(options.email);
	if (!options.email) {
		return;
	}

	if (!options.force && !await UserEmail.canSendValidation(uid, options.email)) {
		throw new Error(`[[error:confirm-email-already-sent, ${emailConfirmInterval}]]`);
	}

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
	await db.set(`confirm:byUid:${uid}`, confirm_code);
	await db.pexpire(`confirm:byUid:${uid}`, emailConfirmExpiry * 60 * 60 * 1000);

	await db.setObject(`confirm:${confirm_code}`, {
		email: options.email,
		uid: uid,
	});
	await db.pexpire(`confirm:${confirm_code}`, emailConfirmExpiry * 60 * 60 * 1000);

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
	if (!confirmObj || !confirmObj.uid) {
		throw new Error('[[error:invalid-data]]');
	}
	const email = normalizeEmail(confirmObj.email);
	if (!email) {
		throw new Error('[[error:invalid-data]]');
	}

	// If another uid has the same email, remove it
	const oldUid = await db.sortedSetScore('email:uid', email);
	if (oldUid) {
		await UserEmail.remove(oldUid, sessionId);
	}

	const oldEmail = await user.getUserField(confirmObj.uid, 'email');
	if (normalizeEmail(oldEmail) && email !== normalizeEmail(oldEmail)) {
		await UserEmail.remove(confirmObj.uid, sessionId);
	} else {
		await user.auth.revokeAllSessions(confirmObj.uid, sessionId);
	}

	await user.setUserField(confirmObj.uid, 'email', email);
	await Promise.all([
		UserEmail.confirmByUid(confirmObj.uid),
		db.delete(`confirm:${code}`),
		events.log({ type: 'email-change', oldEmail, newEmail: email }),
	]);
};

// confirm uid's email via ACP
UserEmail.confirmByUid = async function (uid) {
	const parsedUid = parseInt(uid, 10);
	if (!(parsedUid > 0)) {
		throw new Error('[[error:invalid-uid]]');
	}
	let currentEmail = normalizeEmail(await user.getUserField(parsedUid, 'email'));
	if (!currentEmail) {
		currentEmail = await UserEmail.resolveByUid(parsedUid);
		if (currentEmail) {
			// Restore user hash email from fallback source before confirmation
			await user.setUserField(parsedUid, 'email', currentEmail);
		}
	}
	if (!currentEmail) {
		throw new Error('[[error:invalid-email]]');
	}

	// If another uid has the same email throw error
	const oldUid = await db.sortedSetScore('email:uid', currentEmail);
	if (oldUid && parseInt(oldUid, 10) !== parsedUid) {
		throw new Error('[[error:email-taken]]');
	}

	const confirmedEmails = await db.getSortedSetRangeByScore(`email:uid`, 0, -1, parsedUid, parsedUid);
	if (confirmedEmails.length) {
		// remove old email of user by uid
		await db.sortedSetsRemoveRangeByScore([`email:uid`], parsedUid, parsedUid);
		const emailSortedKeys = confirmedEmails
			.map(normalizeEmail)
			.filter(Boolean)
			.map(email => [`email:sorted`, `${email}:${parsedUid}`]);
		await db.sortedSetRemoveBulk(
			emailSortedKeys
		);
	}
	const timestamp = Date.now();
	await Promise.all([
		db.sortedSetAddBulk([
			['email:uid', parsedUid, currentEmail],
			['email:sorted', 0, `${currentEmail}:${parsedUid}`],
			[`user:${parsedUid}:emails`, timestamp, `${currentEmail}:${timestamp}`],
		]),
		user.setUserField(parsedUid, 'email:confirmed', 1),
		groups.join('verified-users', parsedUid),
		groups.leave('unverified-users', parsedUid),
		user.email.expireValidation(parsedUid),
		user.reset.cleanByUid(parsedUid),
	]);
	await plugins.hooks.fire('action:user.email.confirmed', { uid: parsedUid, email: currentEmail });
};
