import { isIP, isIPv6, SocketAddress } from 'node:net';
import config from 'config';
import proxyaddr from 'proxy-addr';

const fastlySharedSecret = config.get('server.fastlySharedSecret');
const trustedProxies = config.get('server.trustedProxies');

if (!Array.isArray(trustedProxies) || !trustedProxies.every(proxy => typeof proxy === 'string')) {
	throw new TypeError('SERVER_TRUSTED_PROXIES must be a JSON array of strings.');
}

const trustProxy = proxyaddr.compile([ ...trustedProxies, 'loopback', 'linklocal' ]);
const ipv6Zone = /%.*/;

function getSingleHeader (values) {
	return values?.length === 1 && !values[0].includes(',') ? values[0] : undefined;
}

function normalizeIp (ip) {
	if (!isIPv6(ip)) {
		return ip;
	}

	let unscopedIp = ip.replace(ipv6Zone, '');
	let { address } = new SocketAddress({ address: unscopedIp, family: 'ipv6' });
	return /^::ffff:(\d+(?:\.\d+){3})$/.exec(address)?.[1] ?? unscopedIp;
}

function isTrustedProxy (ip) {
	return isIP(ip) !== 0 && trustProxy(ip.replace(ipv6Zone, ''));
}

export default function getIpFromRequest (req) {
	if (fastlySharedSecret) {
		let headers = req.headersDistinct;

		if (getSingleHeader(headers['fastly-shared-secret']) === fastlySharedSecret) {
			let ip = getSingleHeader(headers['fastly-client-ip']);

			if (isIP(ip)) {
				return normalizeIp(ip);
			}
		}
	}

	let ip = proxyaddr(req, isTrustedProxy);
	return normalizeIp(isIP(ip) && !isTrustedProxy(ip) ? ip : req.socket.remoteAddress ?? '');
}
