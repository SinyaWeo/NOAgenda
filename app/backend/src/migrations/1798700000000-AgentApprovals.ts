import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Risky actions of API tokens (deleting, moving into or out of projects, comments others read, changes to many tasks)
 * wait as proposals for the owner's approval. Every token asks for all of them, existing ones included (NULL = all).
 */
export class AgentApprovals1798700000000 implements MigrationInterface {
    name = 'AgentApprovals1798700000000'
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE \`agent_proposals\` (\`id\` int NOT NULL AUTO_INCREMENT, \`createdAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), \`updatedAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), \`userId\` int NOT NULL, \`apiTokenId\` int NULL, \`apiTokenName\` varchar(100) NOT NULL, \`kind\` varchar(10) NOT NULL, \`method\` varchar(10) NOT NULL, \`path\` varchar(1000) NOT NULL, \`body\` json NULL, \`summary\` json NOT NULL, \`versions\` json NOT NULL, \`status\` varchar(10) NOT NULL DEFAULT 'pending', \`result\` json NULL, \`reason\` varchar(500) NULL, \`expiresAt\` datetime NOT NULL, \`decidedAt\` datetime NULL, \`ticketUsedAt\` datetime NULL, INDEX \`IDX_agent_proposals_user\` (\`userId\`, \`status\`), INDEX \`IDX_agent_proposals_token\` (\`apiTokenId\`, \`status\`), PRIMARY KEY (\`id\`)) ENGINE=InnoDB`);
        await queryRunner.query(`ALTER TABLE \`api_tokens\` ADD \`approvalKinds\` json NULL`);
        await queryRunner.query(`ALTER TABLE \`agent_proposals\` ADD CONSTRAINT \`FK_agent_proposals_userId\` FOREIGN KEY (\`userId\`) REFERENCES \`users\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE \`agent_proposals\` ADD CONSTRAINT \`FK_agent_proposals_apiTokenId\` FOREIGN KEY (\`apiTokenId\`) REFERENCES \`api_tokens\`(\`id\`) ON DELETE SET NULL ON UPDATE NO ACTION`);
    }
    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`agent_proposals\` DROP FOREIGN KEY \`FK_agent_proposals_apiTokenId\``);
        await queryRunner.query(`ALTER TABLE \`agent_proposals\` DROP FOREIGN KEY \`FK_agent_proposals_userId\``);
        await queryRunner.query(`ALTER TABLE \`api_tokens\` DROP COLUMN \`approvalKinds\``);
        await queryRunner.query(`DROP TABLE \`agent_proposals\``);
    }
}
