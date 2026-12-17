import { MigrationInterface, QueryRunner } from "typeorm";

/** API tokens limited to chosen projects, each with its own permission. Tokens made before keep reaching everything. */
export class ApiTokenProjects1798500000000 implements MigrationInterface {
    name = 'ApiTokenProjects1798500000000'
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE \`api_token_projects\` (\`id\` int NOT NULL AUTO_INCREMENT, \`createdAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), \`updatedAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), \`apiTokenId\` int NOT NULL, \`projectId\` int NOT NULL, \`scope\` varchar(10) NOT NULL DEFAULT 'read', \`comment\` tinyint NOT NULL DEFAULT 0, INDEX \`IDX_api_token_projects_projectId\` (\`projectId\`), UNIQUE INDEX \`UQ_api_token_projects_token_project\` (\`apiTokenId\`, \`projectId\`), PRIMARY KEY (\`id\`)) ENGINE=InnoDB`);
        await queryRunner.query(`ALTER TABLE \`api_tokens\` ADD \`limited\` tinyint NOT NULL DEFAULT 0`);
        await queryRunner.query(`ALTER TABLE \`api_tokens\` ADD \`personalScope\` varchar(10) NULL`);
        await queryRunner.query(`ALTER TABLE \`api_tokens\` ADD \`personalComment\` tinyint NOT NULL DEFAULT 0`);
        await queryRunner.query(`ALTER TABLE \`api_tokens\` ADD \`ideasScope\` varchar(10) NULL`);
        await queryRunner.query(`ALTER TABLE \`api_token_projects\` ADD CONSTRAINT \`FK_api_token_projects_apiTokenId\` FOREIGN KEY (\`apiTokenId\`) REFERENCES \`api_tokens\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE \`api_token_projects\` ADD CONSTRAINT \`FK_api_token_projects_projectId\` FOREIGN KEY (\`projectId\`) REFERENCES \`nodes\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION`);
    }
    public async down(queryRunner: QueryRunner): Promise<void> {
        // Without its limit such a token would reach everything.
        await queryRunner.query(`DELETE FROM \`api_tokens\` WHERE \`limited\` = 1`);
        await queryRunner.query(`DROP TABLE \`api_token_projects\``);
        await queryRunner.query(`ALTER TABLE \`api_tokens\` DROP COLUMN \`ideasScope\``);
        await queryRunner.query(`ALTER TABLE \`api_tokens\` DROP COLUMN \`personalComment\``);
        await queryRunner.query(`ALTER TABLE \`api_tokens\` DROP COLUMN \`personalScope\``);
        await queryRunner.query(`ALTER TABLE \`api_tokens\` DROP COLUMN \`limited\``);
    }
}
