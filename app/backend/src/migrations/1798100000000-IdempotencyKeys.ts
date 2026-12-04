import { MigrationInterface, QueryRunner } from "typeorm";

/** Keys of creations a client may send twice (offline changes replayed after a lost answer), `IdempotencyService`. */
export class IdempotencyKeys1798100000000 implements MigrationInterface {
    name = 'IdempotencyKeys1798100000000'
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE \`idempotency_keys\` (\`id\` int NOT NULL AUTO_INCREMENT, \`userId\` int NOT NULL, \`scope\` varchar(32) NOT NULL, \`key\` varchar(64) NOT NULL, \`resourceId\` int NULL, \`createdAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), INDEX \`IDX_idempotency_keys_createdAt\` (\`createdAt\`), UNIQUE INDEX \`UQ_idempotency_keys_user_scope_key\` (\`userId\`, \`scope\`, \`key\`), PRIMARY KEY (\`id\`)) ENGINE=InnoDB`);
        await queryRunner.query(`ALTER TABLE \`idempotency_keys\` ADD CONSTRAINT \`FK_idempotency_keys_userId\` FOREIGN KEY (\`userId\`) REFERENCES \`users\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION`);
    }
    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`idempotency_keys\` DROP FOREIGN KEY \`FK_idempotency_keys_userId\``);
        await queryRunner.query(`DROP TABLE \`idempotency_keys\``);
    }
}
