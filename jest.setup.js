// Configuration globale pour Jest
// Charge les variables d'environnement pour les tests
require('dotenv').config({ path: '.env.test' });

// Operator messages (utils/adminI18n.js) follow LANGUAGE, which POSIX shells often define: pin it.
process.env.LANGUAGE = 'en';

// Mock console pour les tests (optionnel)
global.console = {
	...console,
	error: jest.fn(),
	warn: jest.fn(),
	log: jest.fn(),
};
