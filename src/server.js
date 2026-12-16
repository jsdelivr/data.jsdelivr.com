import './lib/startup.js';
import { fileURLToPath } from 'url';
import zlib from 'zlib';
import apmClient from 'elastic-apm-node';
import apmUtils from 'elastic-apm-utils';
import config from 'config';
import Koa from 'koa';
import koaStatic from 'koa-static';
import koaFavicon from 'koa-favicon';
import koaResponseTime from 'koa-response-time';
import koaConditionalGet from 'koa-conditional-get';
import koaCompress from 'koa-compress';
import koaLogger from 'koa-logger';
import koaETag from '@koa/etag';
import koaJson from 'koa-json';
import Router from '@koa/router';
import statuses from 'statuses';
import getIpFromRequest from './lib/client-ip.js';
import apiCatalogHandler from './routes/api-catalog.js';
import debugHandler, { status as debugStatusHandler } from './routes/debug.js';
import heartbeatHandler from './routes/heartbeat.js';
import { router as v1Handler } from './routes/v1.js';

apmClient.addTransactionFilter(apmUtils.apm.transactionFilter({ filterNotSampled: false }));

apmClient.addErrorFilter((payload) => {
	if (payload.context?.custom?.scope || !payload.exception?.handled) {
		return payload;
	}

	return false;
});

const serverConfig = config.get('server');

let server = new Koa();
let router = new Router({ strict: true, sensitive: true });

/**
 * Server config.
 */
server.name = serverConfig.name;
server.keys = serverConfig.keys;
server.silent = server.env === 'production';

/**
 * Resolve the client address before the APM middleware reads it.
 */
server.use((ctx, next) => {
	ctx.request.ip = getIpFromRequest(ctx.req);
	return next();
});

/**
 * Set default headers.
 */
server.use(async (ctx, next) => {
	ctx.set(serverConfig.headers);
	return next();
});

/**
 * Handle favicon requests before anything else.
 */
server.use(koaFavicon(fileURLToPath(new URL('./public/favicon.ico', import.meta.url))));

/**
 * Advertise API documentation and its machine-readable description.
 */
server.use(async (ctx, next) => {
	await next();

	if (!ctx.state.staticFile) {
		ctx.append('Link', `<${serverConfig.host}/v1/spec.yaml>; rel="service-desc"; type="application/yaml", <${serverConfig.docsHost}/docs/data.jsdelivr.com>; rel="service-doc"; type="text/html"`);
	}
});

/**
 * Custom APM tags.
 */
server.use(async (ctx, next) => {
	let userAgent = ctx.headers['user-agent'];

	if (userAgent && !/\bchrome|edge|mozilla|opera|trident\b/i.test(userAgent)) {
		apmClient.addLabels({ userAgent });
	}

	return next();
});

/**
 * Log requests during development.
 */
if (server.env === 'development') {
	server.use(koaLogger());
}

/**
 * Add a X-Response-Time header.
 */
server.use(koaResponseTime());

/**
 * Remove x-forwarded-port because it's wrong for CF + CC combo.
 */
server.use(async (ctx, next) => {
	delete ctx.headers['x-forwarded-port'];
	return next();
});

/**
 * Gzip compression.
 */
server.use(koaCompress({ br: { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } } }));

/**
 * Send response size to APM.
 */
server.use(async (ctx, next) => {
	await next();

	let responseSize = ctx.response.length;

	if (typeof responseSize === 'number') {
		apmClient.addLabels({ responseSize }, false);
	}
});

/**
 * ETag support.
 */
server.use(koaConditionalGet());
server.use(koaETag({ weak: true }));

/**
 * Normalize URLs.
 */
server.use((ctx, next) => {
	let { path, querystring } = ctx.request;

	if (path === '/' || !path.endsWith('/')) {
		return next();
	}

	ctx.status = 301;
	ctx.redirect(path.replace(/^\/+/, '/').replace(/\/+$/, '') + (querystring ? `?${querystring}` : ''));
});

/**
 * Security contact.
 */
server.use((ctx, next) => {
	if (ctx.method !== 'GET' && ctx.method !== 'HEAD') {
		return next();
	}

	if (ctx.path === '/security.txt') {
		ctx.status = 301;
		return ctx.redirect('/.well-known/security.txt');
	}

	if (ctx.path !== '/.well-known/security.txt') {
		return next();
	}

	let expires = new Date(Date.now() + 180 * 24 * 60 * 60 * 1000);

	ctx.type = 'text/plain';
	ctx.body = `Contact: mailto:d@jsdelivr.com\nExpires: ${expires.toISOString()}\n`;
	ctx.set('Cache-Control', 'public, max-age=3600');
});

/**
 * Pretty-print JSON.
 */
server.use(koaJson({ spaces: '\t' }));

/**
 * Replace 502/504 HTTP codes with 500,
 * because Cloudflare requires an enterprise account
 * to serve these correctly.
 */
server.use(async (ctx, next) => {
	await next();

	if ([ 502, 504 ].includes(ctx.status)) {
		ctx.status = 500;
	}
});

/**
 * Add a helper for generating docs links.
 */
server.use((ctx, next) => {
	ctx.getDocsLink = (routeName = ctx._matchedRouteName, method = ctx.method === 'HEAD' ? 'GET' : ctx.method) => {
		return `${serverConfig.docsHost}/docs/data.jsdelivr.com${(routeName && `#${ctx.router.route(routeName).getDocsPath(method)}`) || ''}`;
	};

	return next();
});

/**
 * Always respond with a JSON.
 */
server.use(async (ctx, next) => {
	await next();

	if (!ctx.body) {
		ctx.body = {
			status: ctx.status,
			message: `${statuses.message[ctx.status]}.`,
			links: {
				documentation: ctx.getDocsLink(),
			},
		};
	} else if (!ctx.body.status) {
		ctx.status = 200;
	}

	if (ctx.body.status) {
		ctx.status = ctx.body.status;
	}

	if (!ctx.maxStaleError) {
		ctx.maxStaleError = ctx.maxStale;
	}

	if (ctx.isStale) {
		ctx.set('Cache-Control', `public, max-age=10, stale-if-error=${ctx.maxStaleError}`);
	} else if (ctx.maxAge) {
		ctx.set('Cache-Control', `public, max-age=${ctx.maxAge}${ctx.maxStale ? `, stale-while-revalidate=${ctx.maxStale}, stale-if-error=${ctx.maxStaleError}` : ''}`);
	} else if (ctx.expires) {
		ctx.set('Cache-Control', `public${ctx.maxStale ? `, stale-while-revalidate=${ctx.maxStale}, stale-if-error=${ctx.maxStaleError}` : ''}`);
		ctx.set('Expires', ctx.expires);
	}
});

/**
 * Catch all errors to make sure we respond with a JSON.
 */
server.use(async (ctx, next) => {
	try {
		ctx.status = 400;
		await next();
	} catch (e) {
		ctx.status = e.statusCode || e.status || 500;

		if (ctx.status >= 500 && !e.silent) {
			ctx.app.emit('error', e, ctx);
		}
	}
});

/**
 * API v1.
 */
router.use('/v1', v1Handler.routes(), v1Handler.allowedMethods());

/**
 * API catalog.
 */
router.get('/.well-known/api-catalog', apiCatalogHandler);

/**
 * Debug endpoint.
 */
router.get('/debug/' + serverConfig.debugToken, debugHandler);
router.get('/debug/status/:status/:maxAge?/:delay?', debugStatusHandler);

/**
 * Heartbeat.
 */
router.get('/heartbeat', heartbeatHandler);

/**
 * Routing.
 */
server.use(router.routes()).use(router.allowedMethods());

/**
 * Static files
 */
server.use(async (ctx, next) => {
	await next();

	if (ctx.body) {
		ctx.state.staticFile = true;
	}
});

server.use(koaStatic(fileURLToPath(new URL('./public', import.meta.url)), {
	setHeaders (res) {
		if (server.env === 'production') {
			res.setHeader('Cache-Control', 'public, max-age=600');
		}
	},
}));

/**
 * Koa error handling.
 */
server.on('error', (error, ctx) => {
	let ignore = [ 'ECONNABORTED', 'ECONNRESET', 'EPIPE' ];

	if (ignore.includes(error.code)) {
		return;
	}

	log.error('Koa server error.', error, { ctx });
});

export default server;
