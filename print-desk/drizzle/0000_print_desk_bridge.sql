CREATE TABLE `print_desk_bridge` (
	`id` integer PRIMARY KEY NOT NULL,
	`origin` text NOT NULL,
	`expires_ms` integer NOT NULL,
	CONSTRAINT "print_desk_bridge_singleton" CHECK("print_desk_bridge"."id" = 1)
);
