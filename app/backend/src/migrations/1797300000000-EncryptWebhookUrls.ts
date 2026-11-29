import { MigrationInterface, QueryRunner } from "typeorm";
import { ENCRYPTED_COLUMNS, decryptColumn, reencryptColumn } from "../common/encrypted-columns";
import { secretBox } from "../common/secret-box";

/**
 * Webhook URLs are encrypted at rest like the signing secrets (common/secret-box.ts): an incoming-webhook URL
 * of a chat service (Slack, Discord, Teams, ...) is itself the credential to post there, so a database dump
 * must not reveal it. The column grows to TEXT for the longer encrypted form, and every existing value is
 * encrypted with the current SECRETS_KEY. Running it again changes nothing.
 *
 * Rolling back refuses unless SECRETS_ROLLBACK_DECRYPT=true is set, the explicit "write them back in clear" switch.
 */
export class EncryptWebhookUrls1797300000000 implements MigrationInterface {
    name = 'EncryptWebhookUrls1797300000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`webhook\` MODIFY \`url\` text NOT NULL`);
        // A fresh database (CI, a new install) must migrate even where SECRETS_KEY is not set yet.
        const [{ n }] = await queryRunner.query(`SELECT COUNT(*) AS n FROM \`webhook\` WHERE \`url\` <> ''`);
        if (Number(n) === 0) return;
        const col = ENCRYPTED_COLUMNS.find((c) => c.table === 'webhook' && c.column === 'url')!;
        await reencryptColumn(queryRunner, col, secretBox());
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        if (process.env.SECRETS_ROLLBACK_DECRYPT !== 'true') {
            throw new Error(
                'Reverting EncryptWebhookUrls would store webhook URLs as plain text again. ' +
                'Set SECRETS_ROLLBACK_DECRYPT=true to confirm that this is what you want.',
            );
        }
        const col = ENCRYPTED_COLUMNS.find((c) => c.table === 'webhook' && c.column === 'url')!;
        const [{ k }] = await queryRunner.query(`SELECT COUNT(*) AS k FROM \`webhook\` WHERE \`url\` LIKE 'enc:%'`);
        const n = Number(k) ? await decryptColumn(queryRunner, col, secretBox()) : 0;
        console.warn(`EncryptWebhookUrls reverted: ${n} webhook URL(s) are plain text again.`);
        await queryRunner.query(`ALTER TABLE \`webhook\` MODIFY \`url\` varchar(255) NOT NULL`);
    }
}
