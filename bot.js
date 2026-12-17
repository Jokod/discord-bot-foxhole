require('dotenv').config();
const dns = require('node:dns');
const {
	Client,
	Collection,
	GatewayIntentBits,
	REST,
	Routes,
} = require('discord.js');
const mongoose = require('mongoose');
const getFiles = require('./utils/getFiles');
const { BOT_INVITE_PERMISSIONS } = require('./utils/constants.js');
const { Server, OrderBoard, Operation } = require('./data/models.js');
const Translate = require('./utils/translations.js');
const { adminT } = require('./utils/adminI18n.js');
const { registerProcessAlerts, registerMongoAlerts, reportMongoStartupAttempt } = require('./utils/monitoring.js');

const configureDns = () => {
	try {
		// Atlas peut échouer en résolution DNS IPv6 dans certains environnements.
		dns.setDefaultResultOrder('ipv4first');
	}
	catch {
		console.warn(adminT('LOG_DNS_ORDER_FAILED'));
	}
};

const REQUIRED_ENV = ['TOKEN', 'CLIENT_ID', 'MONGODB_URL', 'MONGODB_NAME'];

/** Fail fast with a clear log when runtime config is missing (Docker without env_file, empty .env, etc.). */
const assertRequiredEnv = () => {
	const missing = REQUIRED_ENV.filter((key) => !process.env[key] || String(process.env[key]).trim() === '');
	if (missing.length === 0) return;

	console.error(adminT('LOG_MISSING_ENV', { vars: missing.join(', ') }));
	process.exit(1);
};


/** ********************************************************************/
// Connect to MongoDB, then load languages/traductions and login
/** ********************************************************************/

const client = new Client({
	intents: [GatewayIntentBits.Guilds],
});

/** ********************************************************************/
// Below we will be making an event handler!

getFiles('./events', (event) => {
	if (event.once) {
		client.once(event.name, (...args) => event.execute(...args, client));
	}
	else {
		client.on(
			event.name,
			async (...args) => await event.execute(...args, client),
		);
	}
});

/** ********************************************************************/
// Define Collections of Slash Commands and interactions

client.slashCommands = new Collection();
client.buttonCommands = new Collection();
client.selectCommands = new Collection();
client.modalCommands = new Collection();
client.autocompleteInteractions = new Collection();
client.languages = new Collection();
client.traductions = new Collection();
client.sessions = new Collection();
client.logs = new Collection();

/** ********************************************************************/
// Registration of Slash-Command Interactions.

getFiles('./interactions/slash', (command) => {
	client.slashCommands.set(command.data.name, command);
});

/** ********************************************************************/
// Registration of Button-Command Interactions.

getFiles('./interactions/buttons', (command) => {
	const ids = Array.isArray(command.id) ? command.id : [command.id];
	ids.forEach((id) => client.buttonCommands.set(id, command));
});

/** ********************************************************************/
// Registration of Modal-Command Interactions.

getFiles('./interactions/modals', (command) => {
	client.modalCommands.set(command.id, command);
});

/** ********************************************************************/
// Registration of select-menus Interactions

getFiles('./interactions/select-menus', (command) => {
	client.selectCommands.set(command.id, command);
});

/** ********************************************************************/
// Registration of Autocomplete Interactions.

getFiles('./interactions/autocomplete', (command) => {
	client.autocompleteInteractions.set(command.name, command);
});

/** ********************************************************************/
// Registration of Slash-Commands in Discord API

const registerSlashCommands = async () => {
	const rest = new REST({ version: '10' }).setToken(process.env.TOKEN);
	const commandJsonData = [
		...Array.from(client.slashCommands.values()).map((c) => c.data.toJSON()),
	];

	try {
		console.log(adminT('LOG_COMMANDS_REFRESHING', { env: process.env.APP_ENV }));

		const route = process.env.APP_ENV === 'dev'
			? Routes.applicationGuildCommands(process.env.CLIENT_ID, process.env.TEST_GUILD_ID)
			: Routes.applicationCommands(process.env.CLIENT_ID);

		await rest.put(
			route,
			{ body: commandJsonData },
		);

		console.log(adminT('LOG_COMMANDS_RELOADED', { env: process.env.APP_ENV }));
	}
	catch (error) {
		if (error.code === 50001) {
			const inviteUrl = `https://discord.com/api/oauth2/authorize?client_id=${process.env.CLIENT_ID}&permissions=${BOT_INVITE_PERMISSIONS}&scope=bot%20applications.commands`;
			console.error(adminT('LOG_COMMANDS_PERMISSION_ERROR'));
			console.error(adminT('LOG_COMMANDS_PERMISSION_FIX'));
			console.error(adminT('LOG_COMMANDS_INVITE_URL', { url: inviteUrl }));
			console.error(`\n${adminT('LOG_COMMANDS_PERMISSION_ALT')}`);
		}
		else {
			console.error(error);
		}
	}
};

/** ********************************************************************/

// Load all languages (sans DB)

getFiles('./languages', (language) => {
	client.languages.set(language.code, language);
});

/** ********************************************************************/

// Load all logs

getFiles('./var/logs', (log) => {
	const logName = log.split('.')[0];
	client.logs.set(logName);
});

/** ********************************************************************/
// Connexion MongoDB puis démarrage du client Discord

const connectToMongoWithRetry = async () => {
	let attempt = 0;

	while (true) {
		attempt += 1;
		try {
			await mongoose.connect(process.env.MONGODB_URL, {
				dbName: process.env.MONGODB_NAME,
				serverSelectionTimeoutMS: 15000,
			});
			console.log(adminT('LOG_MONGO_CONNECTED'));
			reportMongoStartupAttempt(attempt);
			try {
				await OrderBoard.syncIndexes();
			}
			catch (indexErr) {
				console.error(adminT('LOG_MONGO_INDEX_SYNC_FAILED', { model: 'OrderBoard' }), indexErr.message);
			}
			try {
				await Operation.syncIndexes();
			}
			catch (indexErr) {
				console.error(adminT('LOG_MONGO_INDEX_SYNC_FAILED', { model: 'Operation' }), indexErr.message);
			}
			return;
		}
		catch (error) {
			const retryDelayMs = Math.min(60000, 5000 * attempt);
			console.error(
				adminT('LOG_MONGO_CONNECT_FAILED', { attempt, seconds: Math.floor(retryDelayMs / 1000) }),
				error.message,
			);
			reportMongoStartupAttempt(attempt, error);
			await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
		}
	}
};

const startBot = async () => {
	try {
		await connectToMongoWithRetry();
		registerMongoAlerts();
		const servers = await Server.find();
		servers.forEach((server) => {
			client.traductions.set(server.guild_id, server.lang || 'en');
		});
		Translate.prototype.compareTranslationKeys(client);
		await client.login(process.env.TOKEN);
	}
	catch (error) {
		console.error(adminT('LOG_STARTUP_FATAL'), error);
		process.exit(1);
	}
};

const boot = async () => {
	assertRequiredEnv();
	configureDns();
	registerProcessAlerts();
	void registerSlashCommands();
	await startBot();
};

if (require.main === module) {
	boot();
}

module.exports = {
	client,
	configureDns,
	assertRequiredEnv,
	registerSlashCommands,
	connectToMongoWithRetry,
	startBot,
	boot,
};
