import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Personal labels named like a built-in (in English or Czech, ignoring case and surrounding spaces) are merged
 * into the built-in: their task links move to it and the personal label is deleted. A task that already had
 * both keeps one link (UPDATE IGNORE skips it, the cascade removes the rest).
 *
 * The pack is copied here on purpose, frozen as it was when this ran; `label.builtins.ts` may change later.
 * Missing built-in rows are created first (the app's own startup sync runs after migrations; same keys).
 * Not reversible: the merged personal labels are gone.
 */
const PACK: { key: string; color: string; titles: string[] }[] = [
    { key: 'urgent', color: '#ef4444', titles: ['Urgent', 'Naléhavé'] },
    { key: 'important', color: '#f97316', titles: ['Important', 'Důležité'] },
    { key: 'bug', color: '#e11d48', titles: ['Bug', 'Chyba'] },
    { key: 'feature', color: '#3b82f6', titles: ['Feature', 'Funkce'] },
    { key: 'idea', color: '#8b5cf6', titles: ['Idea', 'Nápad'] },
    { key: 'question', color: '#06b6d4', titles: ['Question', 'Dotaz'] },
    { key: 'waiting', color: '#f59e0b', titles: ['Waiting', 'Čeká se'] },
    { key: 'blocked', color: '#6b7280', titles: ['Blocked', 'Blokováno'] },
];

export class MergeBuiltinLabelDuplicates1797600000000 implements MigrationInterface {
    name = 'MergeBuiltinLabelDuplicates1797600000000'
    public async up(queryRunner: QueryRunner): Promise<void> {
        for (const b of PACK) {
            await queryRunner.query(
                `INSERT IGNORE INTO \`labels\` (\`builtinKey\`, \`title\`, \`color\`, \`createdBy\`) VALUES (?, ?, ?, NULL)`,
                [b.key, b.titles[0], b.color],
            );
            const [row] = await queryRunner.query(`SELECT \`id\` FROM \`labels\` WHERE \`builtinKey\` = ?`, [b.key]);
            const names = b.titles.map((t) => t.toLowerCase());
            const marks = names.map(() => '?').join(', ');
            await queryRunner.query(
                `UPDATE IGNORE \`task_labels\` tl INNER JOIN \`labels\` l ON l.\`id\` = tl.\`labelId\` ` +
                    `SET tl.\`labelId\` = ? WHERE l.\`builtinKey\` IS NULL AND LOWER(TRIM(l.\`title\`)) IN (${marks})`,
                [row.id, ...names],
            );
            await queryRunner.query(
                `DELETE FROM \`labels\` WHERE \`builtinKey\` IS NULL AND LOWER(TRIM(\`title\`)) IN (${marks})`,
                names,
            );
        }
    }
    public async down(): Promise<void> {
        // Irreversible: the merged personal labels were deleted.
    }
}
