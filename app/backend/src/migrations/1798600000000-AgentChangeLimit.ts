import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Agents: which token made each change (by id, as names repeat) and what it takes to undo it; a limit on changes per
 * hour for each token, which pauses it when reached. Existing tokens get the default limit.
 */
export class AgentChangeLimit1798600000000 implements MigrationInterface {
    name = 'AgentChangeLimit1798600000000'
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`activities\` ADD \`apiTokenId\` int NULL`);
        await queryRunner.query(`ALTER TABLE \`activities\` ADD \`undoData\` json NULL`);
        await queryRunner.query(`CREATE INDEX \`IDX_activities_apiToken\` ON \`activities\` (\`apiTokenId\`, \`createdAt\`)`);
        await queryRunner.query(`ALTER TABLE \`api_tokens\` ADD \`changeLimit\` int NULL`);
        await queryRunner.query(`ALTER TABLE \`api_tokens\` ADD \`pausedAt\` datetime NULL`);
        await queryRunner.query(`ALTER TABLE \`api_tokens\` ADD \`resumedAt\` datetime NULL`);
    }
    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`api_tokens\` DROP COLUMN \`resumedAt\``);
        await queryRunner.query(`ALTER TABLE \`api_tokens\` DROP COLUMN \`pausedAt\``);
        await queryRunner.query(`ALTER TABLE \`api_tokens\` DROP COLUMN \`changeLimit\``);
        await queryRunner.query(`DROP INDEX \`IDX_activities_apiToken\` ON \`activities\``);
        await queryRunner.query(`ALTER TABLE \`activities\` DROP COLUMN \`undoData\``);
        await queryRunner.query(`ALTER TABLE \`activities\` DROP COLUMN \`apiTokenId\``);
    }
}
