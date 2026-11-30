/**
 * Redefine a senha de uma conta em public.user_profiles (padrão: admin).
 *
 * Uso:
 *   npm run admin:reset-password
 *   npm run admin:reset-password -- outro@email.com
 *
 * A nova senha é pedida no terminal (não fica no histórico do shell).
 * O hash segue o mesmo padrão do login: bcrypt com custo 10.
 */
import bcrypt from "bcryptjs";
import { Client } from "pg";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";

const DEFAULT_EMAIL = "contato@auraregenera.com";

function prompt(question: string, hidden = false): Promise<string> {
  let muted = false;
  const output = new Writable({
    write(chunk, _enc, cb) {
      if (!muted) process.stdout.write(chunk);
      cb();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      resolve(answer);
    });
    muted = hidden;
  });
}

async function main() {
  const email = (process.argv[2] || DEFAULT_EMAIL).toLowerCase().trim();
  const connectionString = process.env.SUPABASE_DIRECT_URL || process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("Defina SUPABASE_DIRECT_URL ou DATABASE_URL no .env.");
  }

  const client = new Client({ connectionString, ssl: { rejectUnauthorized: false } });
  await client.connect();

  try {
    const { rows } = await client.query(
      "SELECT id, email, role FROM public.user_profiles WHERE LOWER(email) = $1 LIMIT 1",
      [email]
    );
    if (rows.length === 0) {
      throw new Error(`Nenhuma conta encontrada com o e-mail ${email}.`);
    }
    const user = rows[0];
    console.log(`Conta encontrada: ${user.email} (role: ${user.role ?? "?"}, id: ${user.id})`);

    const password = await prompt("Nova senha: ", true);
    if (password.length < 6) {
      throw new Error("A senha deve possuir no mínimo 6 caracteres.");
    }
    const confirm = await prompt("Confirme a nova senha: ", true);
    if (password !== confirm) {
      throw new Error("As senhas não conferem.");
    }

    const hash = await bcrypt.hash(password, 10);
    const result = await client.query(
      "UPDATE public.user_profiles SET password_hash = $1, updated_at = NOW() WHERE id = $2",
      [hash, user.id]
    );
    if (result.rowCount !== 1) {
      throw new Error("Nenhuma linha atualizada.");
    }

    const check = await client.query(
      "SELECT password_hash FROM public.user_profiles WHERE id = $1",
      [user.id]
    );
    const ok = await bcrypt.compare(password, check.rows[0].password_hash);
    console.log(ok ? "Senha alterada com sucesso." : "Atenção: a verificação do hash falhou.");
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error("Erro:", err instanceof Error ? err.message : err);
  process.exit(1);
});
