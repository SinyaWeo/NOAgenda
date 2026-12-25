/** The build files a page of the app starts from, as paths. */
const BUILD_FILES = /\/_app\/immutable\/[^"'\s)?#]+/g;

/**
 * True when `html` is a page of this very version of the app: it starts from build files, and all of them are among `files`.
 * A page of another version would ask, without a connection, for files that are not stored; that of a hotel Wi-Fi is none.
 */
export function isOwnPage(html: string, files: ReadonlySet<string>): boolean {
	const used = html.match(BUILD_FILES) ?? [];
	return used.length > 0 && used.every((path) => files.has(path));
}
