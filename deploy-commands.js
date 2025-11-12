import 'dotenv/config';
import { REST, Routes, SlashCommandBuilder } from 'discord.js';

const commands = [
    new SlashCommandBuilder()
        .setName('setup2')
        .setDescription('Send the official Open Ticket message in this channel'),
    new SlashCommandBuilder()
        .setName('set')
        .setDescription('Set the USD amount for a ticket')
        .addNumberOption(option =>
            option.setName('amount')
                .setDescription('USD amount to charge (1-1000000)')
                .setRequired(true)
        )
].map(cmd => cmd.toJSON());

const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);

(async () => {
    try {
        console.log('🌀 Registering slash commands...');
        await rest.put(
            Routes.applicationGuildCommands(process.env.CLIENT_ID, process.env.GUILD_ID),
            { body: commands }
        );
        console.log('✅ Slash commands registered for this guild!');
    } catch (error) {
        console.error('❌ Failed to register commands:', error);
    }
})();
