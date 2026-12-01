import pg from 'pg';
import type { Connector } from 'db0';
type Options = {
    url: string;
} | pg.PoolConfig;
export default function postgresqlConnector(opts: Options): Connector<pg.Pool>;
export {};
