import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Inbox: `nodes.inbox` marks tasks and ideas captured without a project until they are sorted.
 * Dashboard notes become ideas (a done note keeps `status = 'done'`, an open one lands in the inbox)
 * and the `notes` table goes away. Going down recreates the table empty; the ideas stay.
 */
export class InboxMergeNotes1797700000000 implements MigrationInterface {
    name = 'InboxMergeNotes1797700000000'
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`nodes\` ADD \`inbox\` tinyint NOT NULL DEFAULT 0`);
        await queryRunner.query(`CREATE INDEX \`IDX_nodes_inbox_createdBy\` ON \`nodes\` (\`inbox\`, \`createdBy\`)`);
        await queryRunner.query(
            `INSERT INTO \`nodes\` (\`type\`, \`description\`, \`createdBy\`, \`status\`, \`inbox\`, \`createdAt\`, \`updatedAt\`)
             SELECT 'idea', \`text\`, \`userId\`, IF(\`done\`, 'done', NULL), IF(\`done\`, 0, 1), \`createdAt\`, COALESCE(\`doneAt\`, \`updatedAt\`)
             FROM \`notes\` ORDER BY \`userId\`, \`done\`, \`position\`, \`id\``,
        );
        await queryRunner.query(`ALTER TABLE \`notes\` DROP FOREIGN KEY \`FK_notes_userId\``);
        await queryRunner.query(`DROP TABLE \`notes\``);
    }
    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE \`notes\` (\`id\` int NOT NULL AUTO_INCREMENT, \`createdAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), \`updatedAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), \`userId\` int NOT NULL, \`text\` varchar(255) NOT NULL, \`done\` tinyint NOT NULL DEFAULT 0, \`doneAt\` datetime(6) NULL, \`position\` int NOT NULL DEFAULT 0, INDEX \`IDX_notes_user\` (\`userId\`), PRIMARY KEY (\`id\`)) ENGINE=InnoDB`);
        await queryRunner.query(`ALTER TABLE \`notes\` ADD CONSTRAINT \`FK_notes_userId\` FOREIGN KEY (\`userId\`) REFERENCES \`users\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`DROP INDEX \`IDX_nodes_inbox_createdBy\` ON \`nodes\``);
        await queryRunner.query(`ALTER TABLE \`nodes\` DROP COLUMN \`inbox\``);
    }
}
