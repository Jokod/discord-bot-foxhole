const fs = require('fs');
const path = require('path');

const LOG_DIRECTORY = path.join(__dirname, '../var/logs');

let directoryReady = null;

function ensureLogDirectory() {
	if (!directoryReady) {
		directoryReady = fs.promises.mkdir(LOG_DIRECTORY, { recursive: true }).catch((err) => {
			directoryReady = null;
			throw err;
		});
	}
	return directoryReady;
}

/**
 * @param {import('discord.js').Interaction} interaction
 * @returns {string}
 */
function buildLogLine(interaction) {
	const { guild, user, message } = interaction;
	return JSON.stringify({
		dateAndHourUTC: new Date().toISOString(),
		guildId: guild.id,
		guildName: guild.name,
		userId: user.id,
		username: user.username,
		actionType: interaction.type,
		message: { type: message?.type, content: message?.content },
	}) + '\n';
}

/**
 * Append one line to `var/logs/<guildId>.log`. Interactions outside a guild are ignored.
 * @param {import('discord.js').Interaction} interaction
 * @returns {Promise<boolean>} true when a line was written
 */
async function writeInteractionLog(interaction) {
	if (!interaction?.guild) return false;
	await ensureLogDirectory();
	await fs.promises.appendFile(
		path.join(LOG_DIRECTORY, `${interaction.guild.id}.log`),
		buildLogLine(interaction),
		'utf-8',
	);
	return true;
}

module.exports = { writeInteractionLog, buildLogLine, LOG_DIRECTORY };
