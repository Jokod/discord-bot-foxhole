const { Events } = require('discord.js');
const { Server, Stats } = require('../data/models.js');
const Translate = require('../utils/translations.js');
const { v2Text } = require('../utils/componentsV2.js');
const { handleInteractionError } = require('../utils/interactionErrors.js');

async function recordCommandStats(interaction) {
	const { guild, commandName } = interaction;
	if (!guild) return;

	const now = new Date();
	try {
		await Stats.findOneAndUpdate(
			{ guild_id: guild.id },
			[
				{
					$set: {
						name: guild.name,
						created_at: guild.createdAt,
						last_command_at: now,
						member_count: guild.memberCount ?? 0,
						[`last_command_by_type.${commandName}`]: now,
						first_command_at: { $ifNull: ['$first_command_at', '$$NOW'] },
					},
				},
				{
					$set: {
						command_count: { $add: [{ $ifNull: ['$command_count', 0] }, 1] },
						[`command_breakdown.${commandName}`]: {
							$add: [{ $ifNull: [`$command_breakdown.${commandName}`, 0] }, 1],
						},
					},
				},
			],
			{ upsert: true, returnDocument: 'after', updatePipeline: true },
		);
	}
	catch (err) {
		console.error(`[Stats] Failed to record /${commandName}:`, err.message);
	}
}

module.exports = {
	name: Events.InteractionCreate,

	/**
	 * @description Executes when an interaction is created and handle it.

	 * @param {import('discord.js').CommandInteraction & { client: import('../typings').Client }} interaction The interaction which was created
	 */

	async execute(interaction) {
		if (!interaction.isChatInputCommand()) return;

		const { client } = interaction;
		const guildId = interaction.guild?.id;
		const translations = new Translate(client, guildId);

		const command = client.slashCommands.get(interaction.commandName);

		if (!command) return;

		try {
			const server = guildId ? await Server.findOne({ guild_id: guildId }) : null;

			if (command.init && !server) {
				return await interaction.reply(v2Text(translations.translate('SERVER_IS_NOT_INIT'), { ephemeral: true }));
			}

			await command.execute(interaction);
		}
		catch (err) {
			await handleInteractionError(interaction, translations, err);
			return;
		}

		await recordCommandStats(interaction);
	},
};
