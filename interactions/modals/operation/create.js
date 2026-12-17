const { ButtonBuilder, ButtonStyle, ActionRowBuilder } = require('discord.js');
const { Operation, Stats } = require('../../../data/models.js');
const React = require('../../../messages/react.js');
const Translate = require('../../../utils/translations.js');
const { safeEscapeMarkdown } = require('../../../utils/markdown.js');
const { isValidOperationDescription } = require('../../../utils/operation-text.js');
const { parseOperationSchedule } = require('../../../utils/operation-schedule.js');
const { v2Text } = require('../../../utils/componentsV2.js');
const { buildOperationMessagePayload } = require('../../../utils/operationMessage.js');

module.exports = {
	id: 'modal_create_operation',

	async execute(interaction) {
		const { client, guild, user, fields } = interaction;
		const translations = new Translate(client, guild.id);

		const sessionKey = `${guild.id}:${user.id}`;
		const session = client.sessions[sessionKey];
		if (!session) {
			return await interaction.reply(v2Text(translations.translate('INTERACTION_ERROR'), { ephemeral: true }));
		}
		const title = session.title;
		const dateField = fields.getTextInputValue('date');
		const timeField = fields.getTextInputValue('time');
		const durationField = fields.getTextInputValue('duration');
		const descriptionField = fields.getTextInputValue('description');

		const durationRegex = new RegExp('^[0-9]{1,3}$');

		const schedule = parseOperationSchedule(dateField, timeField);
		if (schedule.error === 'date') {
			return await interaction.reply(v2Text(translations.translate('OPERATION_DATE_FORMAT_ERROR'), { ephemeral: true }));
		}
		if (schedule.error === 'time') {
			return await interaction.reply(v2Text(translations.translate('OPERATION_TIME_FORMAT_ERROR'), { ephemeral: true }));
		}
		if (!durationRegex.test(durationField)) {
			return await interaction.reply(v2Text(translations.translate('OPERATION_DURATION_FORMAT_ERROR'), { ephemeral: true }));
		}
		if (!isValidOperationDescription(descriptionField)) {
			return await interaction.reply(v2Text(translations.translate('OPERATION_DESCRIPTION_FORMAT_ERROR'), { ephemeral: true }));
		}

		const { timestamp } = schedule;

		const startButton = new ButtonBuilder()
			.setCustomId('button_create_operation_start')
			.setLabel(translations.translate('START'))
			.setStyle(ButtonStyle.Success);

		const cancelButton = new ButtonBuilder()
			.setCustomId('button_create_operation_cancel')
			.setLabel(translations.translate('CANCEL'))
			.setStyle(ButtonStyle.Danger);

		const actionRow = new ActionRowBuilder().addComponents(startButton, cancelButton);

		try {
			await Operation.create({
				title: `${title}`,
				guild_id: `${interaction.guild.id}`,
				operation_id: `${interaction.id}`,
				owner_id: `${interaction.user.id}`,
				date: `<t:${timestamp}:d>`,
				time: `<t:${timestamp}:t>`,
				duration: durationField,
				description: descriptionField,
				status: 'pending',
			});

			await Stats.findOneAndUpdate(
				{ guild_id: interaction.guild.id },
				{ $inc: { operation_count: 1 } },
				{ upsert: true },
			);

			const operation = {
				title,
				owner_id: interaction.user.id,
				date: `<t:${timestamp}:d>`,
				time: `<t:${timestamp}:t>`,
				duration: durationField,
				description: descriptionField,
			};

			const response = await interaction.reply({
				...buildOperationMessagePayload(
					'pending',
					operation,
					translations,
					translations.translate('OPERATION_CREATE_SUCCESS', { title: safeEscapeMarkdown(title) }),
					[actionRow],
				),
				withResponse: true,
			});

			const message = response.resource?.message ?? await interaction.fetchReply();
			await Operation.updateOne(
				{ guild_id: guild.id, operation_id: `${interaction.id}` },
				{
					operation_id: `${message.id}`,
					channel_id: interaction.channelId || interaction.channel?.id || null,
				},
			);

			delete interaction.client.sessions[sessionKey];

			await React.execute(message);
		}
		catch (error) {
			console.error(error);

			const payload = v2Text(translations.translate('OPERATION_CREATE_ERROR'), { ephemeral: true });
			if (interaction.replied || interaction.deferred) {
				await interaction.followUp(payload).catch(console.error);
			}
			else {
				await interaction.reply(payload);
			}
		}
	},
};
