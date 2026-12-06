import { MigrationInterface, QueryRunner } from "typeorm";

/** The Telegram plugin's own data: each user's linked chat, and the one-time codes for linking (hashed). */
export class TelegramPlugin1798200000000 implements MigrationInterface {
    name = 'TelegramPlugin1798200000000'
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE \`telegram_links\` (\`id\` int NOT NULL AUTO_INCREMENT, \`createdAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), \`updatedAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), \`userId\` int NOT NULL, \`chatId\` varchar(32) NOT NULL, \`label\` varchar(64) NULL, INDEX \`IDX_telegram_links_chatId\` (\`chatId\`), UNIQUE INDEX \`UQ_telegram_links_userId\` (\`userId\`), PRIMARY KEY (\`id\`)) ENGINE=InnoDB`);
        await queryRunner.query(`CREATE TABLE \`telegram_link_codes\` (\`id\` int NOT NULL AUTO_INCREMENT, \`userId\` int NOT NULL, \`codeHash\` char(64) NOT NULL, \`expiresAt\` datetime NOT NULL, \`createdAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), UNIQUE INDEX \`UQ_telegram_link_codes_codeHash\` (\`codeHash\`), INDEX \`IDX_telegram_link_codes_expiresAt\` (\`expiresAt\`), PRIMARY KEY (\`id\`)) ENGINE=InnoDB`);
        await queryRunner.query(`ALTER TABLE \`telegram_links\` ADD CONSTRAINT \`FK_telegram_links_userId\` FOREIGN KEY (\`userId\`) REFERENCES \`users\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE \`telegram_link_codes\` ADD CONSTRAINT \`FK_telegram_link_codes_userId\` FOREIGN KEY (\`userId\`) REFERENCES \`users\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION`);
    }
    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`telegram_link_codes\` DROP FOREIGN KEY \`FK_telegram_link_codes_userId\``);
        await queryRunner.query(`ALTER TABLE \`telegram_links\` DROP FOREIGN KEY \`FK_telegram_links_userId\``);
        await queryRunner.query(`DROP TABLE \`telegram_link_codes\``);
        await queryRunner.query(`DROP TABLE \`telegram_links\``);
        await queryRunner.query(`DELETE FROM \`user_plugin_settings\` WHERE \`pluginKey\` = 'telegram'`);
    }
}
