import { MigrationInterface, QueryRunner } from "typeorm";

/** Single sign-on via OpenID Connect: the providers (admin-managed) and the identities linked to users. */
export class SingleSignOn1797400000000 implements MigrationInterface {
    name = 'SingleSignOn1797400000000'
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE \`oidc_providers\` (\`id\` int NOT NULL AUTO_INCREMENT, \`createdAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), \`updatedAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), \`slug\` varchar(40) NOT NULL, \`name\` varchar(60) NOT NULL, \`issuer\` varchar(512) NOT NULL, \`clientId\` varchar(255) NOT NULL, \`clientSecret\` text NULL, \`scopes\` varchar(255) NOT NULL DEFAULT 'openid email profile', \`linkByEmail\` tinyint NOT NULL DEFAULT 0, \`allowedDomains\` varchar(1024) NULL, \`enabled\` tinyint NOT NULL DEFAULT 1, \`sortOrder\` int NOT NULL DEFAULT 0, UNIQUE INDEX \`IDX_oidc_providers_slug\` (\`slug\`), PRIMARY KEY (\`id\`)) ENGINE=InnoDB`);
        await queryRunner.query(`CREATE TABLE \`user_identities\` (\`id\` int NOT NULL AUTO_INCREMENT, \`createdAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), \`updatedAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), \`userId\` int NOT NULL, \`providerId\` int NOT NULL, \`subject\` varchar(255) NOT NULL, \`email\` varchar(255) NULL, \`lastLoginAt\` datetime NULL, UNIQUE INDEX \`UQ_user_identities_provider_subject\` (\`providerId\`, \`subject\`), UNIQUE INDEX \`UQ_user_identities_user_provider\` (\`userId\`, \`providerId\`), PRIMARY KEY (\`id\`)) ENGINE=InnoDB`);
        await queryRunner.query(`ALTER TABLE \`user_identities\` ADD CONSTRAINT \`FK_user_identities_userId\` FOREIGN KEY (\`userId\`) REFERENCES \`users\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE \`user_identities\` ADD CONSTRAINT \`FK_user_identities_providerId\` FOREIGN KEY (\`providerId\`) REFERENCES \`oidc_providers\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION`);
    }
    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE \`user_identities\` DROP FOREIGN KEY \`FK_user_identities_providerId\``);
        await queryRunner.query(`ALTER TABLE \`user_identities\` DROP FOREIGN KEY \`FK_user_identities_userId\``);
        await queryRunner.query(`DROP TABLE \`user_identities\``);
        await queryRunner.query(`DROP TABLE \`oidc_providers\``);
    }
}
