import { MigrationInterface, QueryRunner } from "typeorm";

/** Public read-only share links for a project or task (`share_links`, token stored as SHA-256). */
export class ShareLinks1797800000000 implements MigrationInterface {
    name = 'ShareLinks1797800000000'
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE \`share_links\` (\`id\` int NOT NULL AUTO_INCREMENT, \`createdAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), \`updatedAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), \`nodeId\` int NOT NULL, \`createdBy\` int NOT NULL, \`tokenHash\` varchar(64) NOT NULL, \`tokenPrefix\` varchar(16) NOT NULL, \`expiresAt\` datetime NULL, \`lastUsedAt\` datetime NULL, INDEX \`IDX_share_links_nodeId\` (\`nodeId\`), INDEX \`IDX_share_links_createdBy\` (\`createdBy\`), UNIQUE INDEX \`UQ_share_links_tokenHash\` (\`tokenHash\`), PRIMARY KEY (\`id\`)) ENGINE=InnoDB`);
        await queryRunner.query(`ALTER TABLE \`share_links\` ADD CONSTRAINT \`FK_share_links_nodeId\` FOREIGN KEY (\`nodeId\`) REFERENCES \`nodes\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE \`share_links\` ADD CONSTRAINT \`FK_share_links_createdBy\` FOREIGN KEY (\`createdBy\`) REFERENCES \`users\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION`);
    }
    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`share_links\` DROP FOREIGN KEY \`FK_share_links_createdBy\``);
        await queryRunner.query(`ALTER TABLE \`share_links\` DROP FOREIGN KEY \`FK_share_links_nodeId\``);
        await queryRunner.query(`DROP TABLE \`share_links\``);
    }
}
