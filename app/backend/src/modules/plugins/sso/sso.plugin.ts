import type { PluginDefinition } from '../../plugin/plugin.types';

/** Key of the plugin that switches single sign-on on and off. */
export const SSO_PLUGIN_KEY = 'sso';

/**
 * Single sign-on via OpenID Connect. The plugin is only the switch (off by default, never on in the demo);
 * the identity providers have their own admin page (`/admin/sso`), because there can be several.
 */
export const ssoPlugin: PluginDefinition = {
  key: SSO_PLUGIN_KEY,
  name: 'Single sign-on (OpenID Connect)',
  description: 'Sign in with an identity provider such as Google, Microsoft Entra ID or Keycloak.',
  adminFields: [],
  userFields: [],
};
