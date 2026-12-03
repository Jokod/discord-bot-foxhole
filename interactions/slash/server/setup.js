const { SlashCommandBuilder, InteractionContextType, PermissionFlagsBits } = require('discord.js');
const { Server } = require('../../../data/models.js');
const Translate = require('../../../utils/translations.js');
const { v2Text, buildV2Payload } = require('../../../utils/componentsV2.js');
const { getRandomColor } = require('../../../utils/colors.js');
const { canManageServer } = require('../../../utils/server-permissions.js');

module.exports = {
	data: new SlashCommandBuilder()
		.setName('setup')
		.setContexts(InteractionContextType.Guild)
		.setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
		.setNameLocalizations({
			'es-ES': 'configurar',
			fr: 'configurer',
			ru: 'настройка',
			'zh-CN': '初始化',
		})
		.setDescription('Command to init the server configuration.')
		.setDescriptionLocalizations({
			'es-ES': 'Comando para inicializar la configuración del servidor.',
			fr: 'Commande pour initialiser la configuration du serveur.',
			ru: 'Команда для инициализации конфигурации сервера.',
			'zh-CN': '初始化服务器配置的命令。',
		})
		.addStringOption(option =>
			option
				.setName('lang')
				.setNameLocalizations({
					'es-ES': 'idioma',
					fr: 'langue',
					ru: 'язык',
					'zh-CN': '语言',
				})
				.setDescription('The language of the server.')
				.setDescriptionLocalizations({
					'es-ES': 'El idioma del servidor.',
					fr: 'La langue du serveur.',
					ru: 'Язык сервера.',
					'zh-CN': '服务器的语言。',
				})
				.setRequired(true)
				.addChoices(
					{ name: 'English', value: 'en' },
					{ name: 'Español', value: 'es' },
					{ name: 'Français', value: 'fr' },
					{ name: 'Russian', value: 'ru' },
					{ name: 'Chinese', value: 'zh-CN' },
				),
		)
		.addStringOption(option =>
			option
				.setName('camp')
				.setNameLocalizations({
					'es-ES': 'campamento',
					fr: 'camp',
					ru: 'лагерь',
					'zh-CN': '营地',
				})
				.setDescription('The camp of the server.')
				.setDescriptionLocalizations({
					'es-ES': 'El campamento del servidor.',
					fr: 'Le camp du serveur.',
					ru: 'Лагерь сервера.',
					'zh-CN': '服务器的营地。',
				})
				.setRequired(true)
				.addChoices(
					{ name: 'Warden', value: 'warden' },
					{ name: 'Colonial', value: 'colonial' },
				),
		)
		.addBooleanOption(option =>
			option
				.setName('logs')
				.setNameLocalizations({
					'es-ES': 'logs',
					fr: 'logs',
					ru: 'логи',
					'zh-CN': '日志',
				})
				.setDescription('Create locked Logs threads for order boards (default: false).')
				.setDescriptionLocalizations({
					'es-ES': 'Crear hilos Logs bloqueados para los tableros de pedidos (predeterminado: falso).',
					fr: 'Créer des threads Logs verrouillés pour les tableaux de commandes (défaut : faux).',
					ru: 'Создавать заблокированные треды логов для досок заказов (по умолчанию: нет).',
					'zh-CN': '为订单面板创建只读日志讨论串（默认：否）。',
				})
				.setRequired(false),
		),
	async execute(interaction) {
		const guild = interaction.guild;
		const translations = new Translate(interaction.client, guild.id);

		if (!canManageServer(interaction)) {
			await interaction.reply(v2Text(translations.translate('NO_PERMS'), { ephemeral: true }));
			return;
		}

		const server = await Server.findOne({ guild_id: guild.id });

		if (server) {
			await interaction.reply(v2Text(translations.translate('SERVER_IS_ALREADY_INIT'), { ephemeral: true }));
			return;
		}

		const lang = interaction.options.getString('lang');
		const camp = interaction.options.getString('camp');
		const logs = interaction.options.getBoolean('logs') ?? false;

		const newServer = new Server({
			guild_id: guild.id,
			lang: lang,
			camp,
			logs,
		});

		await newServer.save();

		interaction.client.traductions.set(guild.id, lang);

		const body = [
			`**${translations.translate('SERVER_TITLE_CONFIGURATION')}**`,
			'',
			`**${translations.translate('SERVER_FIELD_GUILD_NAME')}:** ${guild.name}`,
			`**${translations.translate('SERVER_FIELD_GUILD_ID')}:** ${guild.id}`,
			`**${translations.translate('SERVER_FIELD_GUILD_LANG')}:** ${newServer.lang}`,
			`**${translations.translate('SERVER_FIELD_GUILD_CAMP')}:** ${newServer.camp}`,
			`**${translations.translate('SERVER_FIELD_GUILD_LOGS')}:** ${translations.translate(logs ? 'SERVER_LOGS_ENABLED' : 'SERVER_LOGS_DISABLED')}`,
			'',
			translations.translate('SERVER_IS_INIT'),
		].join('\n');

		return interaction.reply(buildV2Payload({
			children: [body],
			ephemeral: true,
			accentColor: getRandomColor(),
		}));
	},
};
