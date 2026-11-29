import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Optional time of day for start and due dates. Every existing date is a whole day (stored as noon in the
 * user's zone, which is how the date pickers saved it), so both flags start off.
 */
export class TaskTimeOfDay1797100000000 implements MigrationInterface {
    name = 'TaskTimeOfDay1797100000000'
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`nodes\` ADD \`dueHasTime\` tinyint NOT NULL DEFAULT 0`);
        await queryRunner.query(`ALTER TABLE \`nodes\` ADD \`startHasTime\` tinyint NOT NULL DEFAULT 0`);
    }
    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`nodes\` DROP COLUMN \`startHasTime\``);
        await queryRunner.query(`ALTER TABLE \`nodes\` DROP COLUMN \`dueHasTime\``);
    }
}
