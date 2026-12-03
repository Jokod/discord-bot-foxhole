const { Events } = require('discord.js');
const { writeInteractionLog } = require('../utils/logs.js');

module.exports = {
	name: Events.InteractionCreate,
	async execute(interaction) {
		if (interaction.isAutocomplete?.()) return;
		try {
			await writeInteractionLog(interaction);
		}
		catch (err) {
			console.error('[Logs] Failed to write interaction log:', err.message);
		}
	},
};
