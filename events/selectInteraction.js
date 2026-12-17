const { Events } = require('discord.js');
const { Server } = require('../data/models.js');
const Translate = require('../utils/translations.js');
const { v2Text } = require('../utils/componentsV2.js');
const { getPrefix } = require('../shared/customId.js');
const { handleInteractionError } = require('../utils/interactionErrors.js');

module.exports = {
	name: Events.InteractionCreate,

	/**
	 * @description Executes when an interaction is created and handle it.

	 * @param {import('discord.js').SelectMenuInteraction & { client: import('../typings').Client }} interaction The interaction which was created
	 */

	async execute(interaction) {
		if (!interaction.isStringSelectMenu()) return;
		if (!interaction.guild) return;

		const { client } = interaction;
		const guildId = interaction.guild.id;
		const translations = new Translate(client, guildId);

		const command = client.selectCommands.get(interaction.customId) || client.selectCommands.get(getPrefix(interaction.customId));

		if (!command) {
			return await require('../messages/defaultSelectError').execute(interaction);
		}

		try {
			const server = await Server.findOne({ guild_id: guildId });

			if (command.init && !server) {
				return await interaction.reply(v2Text(translations.translate('SERVER_IS_NOT_INIT'), { ephemeral: true }));
			}

			await command.execute(interaction);
		}
		catch (err) {
			await handleInteractionError(interaction, translations, err);
		}
	},
};
