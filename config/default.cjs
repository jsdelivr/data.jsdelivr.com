const { version } = require('../package.json');

module.exports = {
	server: {
		host: 'https://data.jsdelivr.com',
		docsHost: 'https://www.jsdelivr.com',
		port: 4454,
		processes: 1,
		debugToken: '',
		trustedProxies: [],
		fastlySharedSecret: '',
		userAgent: `data.jsdelivr.com/${version} (https://github.com/jsdelivr/data.jsdelivr.com)`,
		headers: {
			'Access-Control-Allow-Origin': '*',
			'Access-Control-Expose-Headers': '*',
			'Cache-Control': 'no-cache, no-store, must-revalidate',
			'Cross-Origin-Resource-Policy': 'cross-origin',
			'Timing-Allow-Origin': '*',
			'Vary': 'Accept-Encoding',
			'X-Robots-Tag': 'noindex',
		},
	},
	db: {
		type: 'mysql',
		connection: {
			host: 'localhost',
			port: 3306,
			user: 'root',
			password: 'root',
			database: 'jsdelivr-stats',
		},
	},
	redis: {
		db: 0,
		host: '',
		port: '',
		password: undefined,
	},
	v1: {
		cdn: {
			sourceUrl: 'https://cdn.jsdelivr.net',
		},
		npm: {
			sourceUrl: [ 'https://registry.npmjs.org' ],
		},
		gh: {
			apiToken: '',
			sourceUrl: 'https://api.github.com',
		},
		maxAgeStatic: 365 * 24 * 60 * 60,
		maxStaleStatic: 24 * 60 * 60,
		maxAgeOneWeek: 7 * 24 * 60 * 60,
		maxStaleOneWeek: 24 * 60 * 60,
		maxAgeShort: 5 * 60,
		maxStaleShort: 60 * 60,
		maxStaleError: 24 * 60 * 60,
	},
};
