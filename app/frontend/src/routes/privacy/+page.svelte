<script lang="ts">
	import LegalPage from '#lib/components/LegalPage.svelte';
	import { t } from '#lib/i18n/index.js';
	import { OPERATOR_NAME, CONTACT_EMAIL, LAST_UPDATED } from '#lib/legal.js';
	const operator = OPERATOR_NAME || '[Operator name and address]';
	const contact = CONTACT_EMAIL || '[contact email]';
</script>

<LegalPage title={t('legal.privacy.title')}>
	<p class="meta">{t('legal.lastUpdated', { date: LAST_UPDATED })}</p>

	<p>
		This policy explains what personal data NOAgenda ("the service") stores about you, why, and what you can
		do about it. The service is operated by <strong>{operator}</strong> ("we"). Questions:
		<a href="mailto:{contact}">{contact}</a>.
	</p>

	<h2>1. What we store</h2>
	<ul>
		<li>
			<strong>Account:</strong> username, email address, password (stored only as a salted bcrypt hash, never in
			readable form), optional display name and avatar, and your preferences (theme, timezone, language).
		</li>
		<li>
			<strong>Your content:</strong> projects, tasks, ideas and the documents in them, comments, labels, teams,
			saved filters, templates, attachments you upload, notifications and similar items you create in the app. From
			a photo you upload as your avatar we remove what the camera wrote into it, such as the place it was taken
			(animated GIFs are kept as they are); attachments are stored exactly as you upload them.
		</li>
		<li>
			<strong>Activity log and text history:</strong> who created, changed, moved, shared or deleted a project or
			task and when, and earlier versions of titles, descriptions and documents. The people who can open the item
			can see them.
		</li>
		<li>
			<strong>Security and technical data:</strong> for each signed-in device the browser/app name and IP address,
			and the time it was last used (shown to you under Settings → Active Sessions); standard server logs, which
			can contain IP addresses, the username and IP address of failed sign-in attempts and, when an email could
			not be delivered, its address. This is used only to keep accounts secure and the service running.
		</li>
		<li>
			<strong>Two-factor authentication</strong> (only if you turn it on): the secret shared with your authenticator
			app, stored encrypted, and your recovery codes, stored only in a form they cannot be read back from.
		</li>
		<li>
			<strong>Linked sign-in accounts</strong> (only if you use single sign-on): for each account at an identity
			provider (such as Google or Microsoft) linked to yours, the provider's identifier for that account, the email
			address it reported and when you last signed in with it. You can remove them under Settings.
		</li>
		<li>
			<strong>Notification channels</strong> (only if you turn one on): which notifications you chose to receive
			there and whether the last delivery worked; for a chat webhook (Slack, Discord, Teams, Mattermost) the webhook
			address you entered, stored encrypted; for Telegram the identifier and name of the chat you linked. You can
			turn them off or disconnect under Settings → Notification channels.
		</li>
		<li>
			<strong>Webhooks</strong> (only if you create one): the address you entered and its signing secret, both stored
			encrypted, which events it gets and how the last delivery ended. You can delete them under Settings → Webhooks.
		</li>
		<li>
			<strong>Calendar links</strong> (only if you create one): its name, the project it covers if you chose one
			and when it was last used. Only a hash of the link's secret and its first few characters are stored.
		</li>
		<li>
			<strong>Public links</strong> (only if you create one): which project or task it shows, when you created it,
			its expiry date if you set one and when it was last opened. Only a hash of the link's secret is stored, never
			the link itself. Creating and revoking a link is recorded in the activity log.
		</li>
		<li>
			<strong>API tokens</strong> (only if you create one, for example for an AI agent): its name, what it may do
			and reach, when it was created and last used, and its expiry date if you set one. Only a hash of the token
			and its first few characters are stored. Changes made with it are recorded in the activity log under its name.
			If a token asks for something that needs your approval, we store that request with its content until 30 days
			after it expires.
		</li>
		<li>
			<strong>Consent record:</strong> the time you accepted the Terms and this policy when registering.
		</li>
	</ul>
	<p>
		We do not use advertising, analytics or tracking tools and we do not sell or share your data for
		marketing.
	</p>

	<h2>2. Cookies and browser storage</h2>
	<p>Only what is strictly necessary for the service to work:</p>
	<ul>
		<li>a sign-in cookie (<code>noa_rt</code>, HttpOnly, valid up to 30 days) that keeps you signed in;</li>
		<li>
			a short-lived access token (15 minutes) and a few preferences (theme, language, sidebar state, whether
			ideas are shown) in your browser's local storage;
		</li>
		<li>
			copies of what you recently opened (such as your projects, tasks and ideas) and changes you made while
			offline that are not sent yet, in your browser's storage, so the app can be used without a connection.
		</li>
	</ul>
	<p>
		Because these are essential, no cookie consent banner is shown. When you sign out, the sign-in cookie, the
		access token, the copies and any unsent changes are removed; the preferences stay in the browser. If your
		session ends by itself (for example because it expired), unsent changes stay on that device until you sign
		in again, so they are not lost. On a shared computer, always sign out.
	</p>

	<h2>3. Why we process it</h2>
	<p>
		To provide the service you signed up for (account, task management, collaboration, security emails), and
		our legitimate interest in keeping it secure and preventing abuse. We process your content only on your
		instructions. [Operator: confirm the legal bases that apply in your jurisdiction.]
	</p>

	<h2>4. Who sees your data</h2>
	<ul>
		<li>
			<strong>People you collaborate with:</strong> anything in a project you share is visible to the people (or
			teams) you shared it with. Your username and display name are visible to other signed-in users so they can
			add you to projects.
		</li>
		<li>
			<strong>Administrators of this service:</strong> they see all accounts with their email addresses, and the
			activity log of all projects and tasks, including private ones, with their titles and what changed. They can
			take over a project or hand it to someone else, for which a reason is recorded, and lock or delete accounts.
			They can also switch the service to single-user mode, which gives all content to one administrator and deletes
			the other accounts. Whoever runs the server can technically access everything stored on it.
		</li>
		<li>
			<strong>Your avatar:</strong> anyone who has the address of the picture can open it, also without an account.
			The address is random and is shown only to signed-in users. You can remove the picture in your profile.
		</li>
		<li>
			<strong>Anyone with a public link:</strong> if you share a project or task by a public link, anyone who has
			the link can read that item and everything in it (titles, descriptions, status, priority, dates and progress)
			without an account. If you tick "Include documents" when you make the link, they can read the documents of
			everything in it too, also those added later. It does not show people, comments, attachments or labels. The
			link stops working when it expires, when you revoke it or when the administrator turns public links off.
		</li>
		<li>
			<strong>Service providers (processors):</strong> hosting [hosting provider, location] and email delivery [email
			provider], solely to run the service. [Operator: list your actual providers.]
		</li>
		<li>
			<strong>Identity providers</strong> (only if you sign in through one): when you choose to sign in with a provider
			such as Google or Microsoft, that provider learns that you are signing in to this service and sends us your
			account identifier and email address. Its own privacy policy covers what it does.
		</li>
		<li>
			<strong>Chat services</strong> (only if you turn on a notification channel): the notifications you chose,
			with their text (such as a task title) and a link to the item, are sent to the service you picked (Slack,
			Discord, Microsoft Teams, Mattermost or Telegram). Its own privacy policy covers what it does with them.
		</li>
		<li>
			<strong>Receivers of webhooks</strong> (only if one is set up): the changes it covers, with their content,
			are sent to the address you entered. A project's managers can set one up for the whole project, which then
			also sends what you do in it.
		</li>
		<li>
			<strong>Anyone with your calendar link</strong> (only if you create one): the link shows the titles, descriptions
			and dates of your tasks without signing in, so give it only to your calendar application, whose provider then
			receives them. The link stops working when you delete it.
		</li>
		<li>
			<strong>AI agents and other tools you connect</strong> (only if you give one an API token): it can read whatever
			the token allows, including what other people wrote in projects shared with you, and what it reads is sent
			to the AI service it uses. You choose the agent and that service; its own privacy policy covers what it does
			with the data. We do not send your data to any AI service ourselves. People you share a project with can connect
			agents of their own, which can then read that project. You can limit or delete your tokens under Settings
			→ API tokens; that does not remove what an agent has already read.
		</li>
		<li>We disclose data to authorities only where legally required.</li>
	</ul>

	<h2>5. How long we keep it</h2>
	<ul>
		<li>
			Account data and content: until you delete your account. If this site asks new users to confirm their
			email address, an account that signed up and was never confirmed is deleted after 7 days.
		</li>
		<li>
			When you ask to delete your account it is scheduled for deletion after a <strong>
				7-day grace period
			</strong> (you can cancel during that time). After that your account and the projects you own are permanently
			removed, together with their tasks, documents, comments, attachments and history, and so are your ideas and
			your comments and files in other people's projects.
		</li>
		<li>
			What stays after that: tasks you created and documents you wrote in other people's projects, and what
			the activity log and text history there say about them, with "Deleted user" instead of your name.
			Notifications other people already received and texts in which they mentioned you can still contain your
			username. If an administrator deletes your account and hands your projects to someone else, your files
			in them go to the new owner and your comments stay without your name.
		</li>
		<li>
			Deleted projects, tasks, ideas and documents: in the trash for [30] days, then removed for good. You can
			empty your trash earlier; a document is removed earlier only by the owner of the item it belongs to.
		</li>
		<li>
			Activity log: [365] days. Text history: as long as the item exists (of a document its last 50 versions
			at most, fewer when they are long). Read notifications: 90 days.
		</li>
		<li>
			Public links: until you revoke them or the item or your account is deleted (an expired link stops
			working but stays listed under Settings → Public links until you remove it).
		</li>
		<li>
			Notification channel settings, a linked Telegram chat, webhooks, calendar links and API tokens: until
			you disconnect or delete them or delete your account.
		</li>
		<li>Backups made before deletion are overwritten on a rolling schedule of about [14] days.</li>
		<li>
			Server logs, including failed sign-in attempts: until they reach a set size, when the oldest entries are
			overwritten.
		</li>
	</ul>

	<h2>6. Your rights</h2>
	<ul>
		<li>
			<strong>Access and portability:</strong> Settings → Data export downloads your data as a JSON file. Files
			you uploaded are listed in it; download them from their tasks. For anything else we hold about you, contact
			us.
		</li>
		<li><strong>Correction:</strong> edit your profile and settings at any time.</li>
		<li><strong>Deletion:</strong> Settings → Account Deletion.</li>
		<li>
			<strong>Objection, restriction, complaint:</strong> contact us at
			<a href="mailto:{contact}">{contact}</a>. You may also complain to your data protection authority.
		</li>
	</ul>

	<h2>7. Security</h2>
	<p>
		Connections are encrypted (HTTPS). Passwords are hashed; sign-in sessions can be revoked at any time;
		accounts are temporarily locked after repeated failed sign-ins; access to data is restricted to its owner
		and the people it is shared with. No system is perfectly secure; if a breach affects you we will notify
		you as required by law.
	</p>

	<h2>8. Children</h2>
	<p>The service is not intended for children under [16]. Do not register if you are younger.</p>

	<h2>9. Changes</h2>
	<p>
		We will publish changes on this page and update the date above. [Operator: say how you tell users about
		material changes, for example by email.]
	</p>
</LegalPage>
