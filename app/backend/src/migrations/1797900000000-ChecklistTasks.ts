import { MigrationInterface, QueryRunner } from "typeorm";

/** Checklist tasks: `nodes.isChecklist`, their items (`checklist_items`) and x/y per cycle in `task_completions`. */
export class ChecklistTasks1797900000000 implements MigrationInterface {
    name = 'ChecklistTasks1797900000000'
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`nodes\` ADD \`isChecklist\` tinyint NOT NULL DEFAULT 0`);
        await queryRunner.query(`CREATE TABLE \`checklist_items\` (\`id\` int NOT NULL AUTO_INCREMENT, \`createdAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), \`updatedAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), \`nodeId\` int NOT NULL, \`title\` varchar(500) NOT NULL, \`done\` tinyint NOT NULL DEFAULT 0, \`position\` double NOT NULL DEFAULT 0, \`doneAt\` datetime NULL, INDEX \`IDX_checklist_items_node\` (\`nodeId\`, \`position\`), PRIMARY KEY (\`id\`)) ENGINE=InnoDB`);
        await queryRunner.query(`ALTER TABLE \`checklist_items\` ADD CONSTRAINT \`FK_checklist_items_nodeId\` FOREIGN KEY (\`nodeId\`) REFERENCES \`nodes\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE \`task_completions\` ADD \`itemsDone\` int NULL`);
        await queryRunner.query(`ALTER TABLE \`task_completions\` ADD \`itemsTotal\` int NULL`);
    }
    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`task_completions\` DROP COLUMN \`itemsTotal\``);
        await queryRunner.query(`ALTER TABLE \`task_completions\` DROP COLUMN \`itemsDone\``);
        await queryRunner.query(`ALTER TABLE \`checklist_items\` DROP FOREIGN KEY \`FK_checklist_items_nodeId\``);
        await queryRunner.query(`DROP TABLE \`checklist_items\``);
        await queryRunner.query(`ALTER TABLE \`nodes\` DROP COLUMN \`isChecklist\``);
    }
}
