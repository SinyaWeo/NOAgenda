import { MigrationInterface, QueryRunner } from "typeorm";

/** Secret iCalendar subscription URLs (only a SHA-256 of the token is stored). */
export class CalendarFeeds1797200000000 implements MigrationInterface {
    name = 'CalendarFeeds1797200000000'
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE \`calendar_feeds\` (\`id\` int NOT NULL AUTO_INCREMENT, \`createdAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), \`updatedAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), \`userId\` int NOT NULL, \`name\` varchar(255) NOT NULL, \`tokenHash\` varchar(64) NOT NULL, \`tokenPrefix\` varchar(16) NOT NULL, \`projectId\` int NULL, \`lastUsedAt\` datetime NULL, INDEX \`IDX_calendar_feeds_userId\` (\`userId\`), UNIQUE INDEX \`IDX_6a85c5c36f35f93a86f75b5262\` (\`tokenHash\`), PRIMARY KEY (\`id\`)) ENGINE=InnoDB`);
        await queryRunner.query(`ALTER TABLE \`calendar_feeds\` ADD CONSTRAINT \`FK_calendar_feeds_userId\` FOREIGN KEY (\`userId\`) REFERENCES \`users\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE \`calendar_feeds\` ADD CONSTRAINT \`FK_calendar_feeds_projectId\` FOREIGN KEY (\`projectId\`) REFERENCES \`nodes\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION`);
    }
    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`calendar_feeds\` DROP FOREIGN KEY \`FK_calendar_feeds_projectId\``);
        await queryRunner.query(`ALTER TABLE \`calendar_feeds\` DROP FOREIGN KEY \`FK_calendar_feeds_userId\``);
        await queryRunner.query(`DROP TABLE \`calendar_feeds\``);
    }
}
