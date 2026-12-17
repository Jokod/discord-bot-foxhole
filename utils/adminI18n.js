'use strict';

/**
 * Messages addressed to the bot operator (console logs, alerts), as opposed to the per-guild
 * messages of utils/translations.js. The language comes from the LANGUAGE environment variable.
 */

const LANGUAGES = {
	en: require('../languages/en.js'),
	fr: require('../languages/fr.js'),
	es: require('../languages/es.js'),
	ru: require('../languages/ru.js'),
	'zh-cn': require('../languages/zh-cn.js'),
};

const DEFAULT_LANG = 'en';

/**
 * Accepts a plain code ("fr", "zh-cn") or a POSIX value ("fr_FR.UTF-8", "fr_FR:fr", "zh_CN").
 * @param {string} [raw]
 * @returns {string} a key of LANGUAGES
 */
function resolveAdminLanguage(raw = process.env.LANGUAGE) {
	for (const candidate of String(raw ?? '').split(':')) {
		const code = candidate.toLowerCase().replace(/[.@].*$/, '').replace(/_/g, '-');
		if (LANGUAGES[code]) return code;
		const base = code.split('-')[0];
		if (LANGUAGES[base]) return base;
	}
	return DEFAULT_LANG;
}

/**
 * @param {string} key translation key (ALERT_*, LOG_*)
 * @param {Record<string, string|number>} [params] values for %placeholders%
 * @returns {string} the translation, the English one when missing, else the key itself
 */
function adminT(key, params = {}) {
	const lang = resolveAdminLanguage();
	const sentence = LANGUAGES[lang][key] ?? LANGUAGES[DEFAULT_LANG][key] ?? key;
	return Object.entries(params).reduce(
		// Function replacer: a value such as "$&" (guild names are user-controlled) must stay literal.
		(text, [name, value]) => text.replaceAll(`%${name}%`, () => String(value)),
		sentence,
	);
}

module.exports = { adminT, resolveAdminLanguage };
