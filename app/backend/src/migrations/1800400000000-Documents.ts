import { MigrationInterface, QueryRunner } from "typeorm";

/** Markdown documents of tasks, projects and ideas, with their versions. Existing public links stay without them. */
export class Documents1800400000000 implements MigrationInterface {
    name = 'Documents1800400000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE \`documents\` (\`id\` int NOT NULL AUTO_INCREMENT, \`createdAt\` datetime(6) NOT NULL DEFAULT current_timestamp(6), \`updatedAt\` datetime(6) NOT NULL DEFAULT current_timestamp(6) ON UPDATE current_timestamp(6), \`deletedAt\` datetime(6) NULL, \`deletedBy\` int NULL, \`nodeId\` int NOT NULL, \`title\` varchar(255) NOT NULL, \`content\` mediumtext NOT NULL, \`order\` double NOT NULL, \`version\` int NOT NULL DEFAULT '1', \`createdBy\` int NULL, \`updatedBy\` int NULL, INDEX \`IDX_documents_deletedAt\` (\`deletedAt\`), INDEX \`IDX_documents_nodeId\` (\`nodeId\`), INDEX \`IDX_documents_createdBy\` (\`createdBy\`), INDEX \`IDX_documents_updatedBy\` (\`updatedBy\`), PRIMARY KEY (\`id\`)) ENGINE=InnoDB`);
        await queryRunner.query(`CREATE TABLE \`document_revisions\` (\`id\` int NOT NULL AUTO_INCREMENT, \`createdAt\` datetime(6) NOT NULL DEFAULT current_timestamp(6), \`updatedAt\` datetime(6) NOT NULL DEFAULT current_timestamp(6) ON UPDATE current_timestamp(6), \`documentId\` int NOT NULL, \`version\` int NOT NULL, \`title\` varchar(255) NOT NULL, \`content\` mediumtext NOT NULL, \`actorId\` int NULL, \`actorName\` varchar(100) NULL, INDEX \`IDX_document_revisions_document\` (\`documentId\`, \`id\`), INDEX \`IDX_document_revisions_actor\` (\`actorId\`, \`id\`), PRIMARY KEY (\`id\`)) ENGINE=InnoDB`);
        await queryRunner.query(`ALTER TABLE \`documents\` ADD CONSTRAINT \`FK_documents_nodeId\` FOREIGN KEY (\`nodeId\`) REFERENCES \`nodes\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE \`documents\` ADD CONSTRAINT \`FK_documents_createdBy\` FOREIGN KEY (\`createdBy\`) REFERENCES \`users\`(\`id\`) ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE \`documents\` ADD CONSTRAINT \`FK_documents_updatedBy\` FOREIGN KEY (\`updatedBy\`) REFERENCES \`users\`(\`id\`) ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE \`document_revisions\` ADD CONSTRAINT \`FK_document_revisions_documentId\` FOREIGN KEY (\`documentId\`) REFERENCES \`documents\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE \`share_links\` ADD \`includesDocuments\` tinyint NOT NULL DEFAULT 0`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`share_links\` DROP COLUMN \`includesDocuments\``);
        await queryRunner.query(`DROP TABLE \`document_revisions\``);
        await queryRunner.query(`DROP TABLE \`documents\``);
    }
}
