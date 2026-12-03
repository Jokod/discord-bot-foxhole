const { PermissionFlagsBits } = require('discord.js');

/**
 * Server-level configuration (setup, language, camp, logs, reset): Manage Server only.
 * @param {import('discord.js').Interaction} interaction
 * @returns {boolean}
 */
function canManageServer(interaction) {
	return Boolean(interaction.member?.permissions?.has(PermissionFlagsBits.ManageGuild));
}

module.exports = { canManageServer };
