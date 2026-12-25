import { MigrationInterface, QueryRunner } from "typeorm";

/** Comments can be edited in the app: when it last happened, shown next to the comment. */
export class CommentEditedAt1799800000000 implements MigrationInterface {
    name = 'CommentEditedAt1799800000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`comments\` ADD \`editedAt\` datetime NULL`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`comments\` DROP COLUMN \`editedAt\``);
    }
}
