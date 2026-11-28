import { MigrationInterface, QueryRunner } from "typeorm";

/** Personal project and task templates: a JSON snapshot of a subtree, never live nodes. */
export class Templates1796900000000 implements MigrationInterface {
    name = 'Templates1796900000000'
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE \`templates\` (\`id\` int NOT NULL AUTO_INCREMENT, \`createdAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), \`updatedAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), \`name\` varchar(255) NOT NULL, \`description\` text NULL, \`kind\` enum ('project', 'task') NOT NULL, \`data\` json NOT NULL, \`userId\` int NOT NULL, INDEX \`IDX_templates_userId\` (\`userId\`), PRIMARY KEY (\`id\`)) ENGINE=InnoDB`);
        await queryRunner.query(`ALTER TABLE \`templates\` ADD CONSTRAINT \`FK_templates_userId\` FOREIGN KEY (\`userId\`) REFERENCES \`users\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION`);
    }
    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`templates\` DROP FOREIGN KEY \`FK_templates_userId\``);
        await queryRunner.query(`DROP TABLE \`templates\``);
    }
}
