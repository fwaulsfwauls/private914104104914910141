import 'dotenv/config';
import {
  Client,
  GatewayIntentBits,
  Partials,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  Events,
  PermissionsBitField,
  ChannelType,
  REST,
  Routes,
  SlashCommandBuilder,
} from 'discord.js';
import { ethers } from 'ethers';
import { Keypair, Connection, LAMPORTS_PER_SOL, sendAndConfirmTransaction, SystemProgram, Transaction, PublicKey } from '@solana/web3.js';
import TronWeb from 'tronweb';
import fetch from 'node-fetch';

// ------------------- Discord Client -------------------
const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages],
  partials: [Partials.Channel]
});

// ------------------- Providers -------------------
const ETH_PROVIDER = new ethers.JsonRpcProvider(process.env.ETH_RPC || 'https://mainnet.infura.io/v3/YOUR_INFURA_PROJECT_ID');
const SOL_CONNECTION = new Connection('https://api.mainnet-beta.solana.com');

// ------------------- Supported Networks -------------------
const NETWORKS = ['ETH', 'SOL', 'TRX']; // BTC & LTC removed
const activeTickets = new Map();

// ------------------- Slash Commands -------------------
const commands = [
  new SlashCommandBuilder()
    .setName('setup2')
    .setDescription('Open the official multi-chain payment ticket')
    .toJSON(),
  new SlashCommandBuilder()
    .setName('set')
    .setDescription('Set the USD amount for a ticket')
    .addNumberOption(option => option
      .setName('amount')
      .setDescription('USD amount to charge (1-1000000)')
      .setRequired(true)
    )
    .toJSON()
];

async function registerCommands() {
  const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
  try {
    await rest.put(
      Routes.applicationGuildCommands(process.env.CLIENT_ID, process.env.GUILD_ID),
      { body: commands }
    );
    console.log('✅ Slash commands registered');
  } catch (err) {
    console.error('❌ Failed to register commands:', err);
  }
}

// ------------------- Bot Ready -------------------
client.once('ready', async () => {
  console.log(`✅ Logged in as ${client.user.tag}`);
  await registerCommands();
});

// ------------------- /setup2 Command -------------------
client.on(Events.InteractionCreate, async interaction => {
  if (!interaction.isChatInputCommand()) return;
  if (interaction.commandName === 'setup2') {
    const embed = new EmbedBuilder()
      .setTitle('🎟️ Multi-Chain Payment Ticket')
      .setDescription('To Open a Ticket Choose the network to pay with below.\n\n⚠️ Important Notice: Our team will never DM you first for payments. All transactions are conducted securely through cryptocurrency within this server. Please stay alert and avoid any scams or suspicious messages claiming to be from us. Always open a ticket here for purchases to ensure your safety.')
      .setColor('Blue')
      .setFooter({ text: 'Only Ethereum, Solana, and Tron cryptocurrency payments are supported at the moment.' });

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('network_eth').setLabel('Ethereum').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('network_sol').setLabel('Solana').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('network_trx').setLabel('Tron').setStyle(ButtonStyle.Danger)
    );

    await interaction.reply({ content: '✅ Payment system initialized!', ephemeral: true });
    await interaction.channel.send({ embeds: [embed], components: [row] });
  }
});

// ------------------- Ticket Creation -------------------
client.on(Events.InteractionCreate, async interaction => {
  if (!interaction.isButton()) return;

  const networkMap = {
    'network_eth': 'ETH',
    'network_sol': 'SOL',
    'network_trx': 'TRX'
  };
  const network = networkMap[interaction.customId];
  if (!network) return;

  const member = interaction.member;
  const guild = interaction.guild;

  // Create ticket channel
  const ticketChannel = await guild.channels.create({
    name: `ticket-${member.user.username}-${network.toLowerCase()}`,
    type: ChannelType.GuildText,
    permissionOverwrites: [
      { id: guild.id, deny: [PermissionsBitField.Flags.ViewChannel] },
      { id: member.id, allow: [PermissionsBitField.Flags.ViewChannel] }
    ]
  });

  // Generate temporary wallet
  let tempWallet = {};
  switch (network) {
    case 'ETH':
      const ethWallet = ethers.Wallet.createRandom();
      tempWallet = { address: ethWallet.address, privateKey: ethWallet.privateKey };
      break;
    case 'SOL':
      const solWallet = Keypair.generate();
      tempWallet = { address: solWallet.publicKey.toBase58(), keypair: solWallet };
      break;
    case 'TRX':
      const tronWallet = TronWeb.utils.accounts.generateAccount();
      tempWallet = { address: tronWallet.address.base58, privateKey: tronWallet.privateKey };
      break;
  }

  const ownerAddress = process.env[`OWNER_${network}`];

  const step1Embed = new EmbedBuilder()
    .setTitle('💰 Step 1: Prepare Your Payment')
    .setDescription(
      `Hello <@${member.id}>,\n\n` +
      `You are about to start a secure payment process using **${network}**.\n\n` +
      `Click "Start Payment" below to begin.`
    )
    .setColor('Green');

  const startRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('start_payment').setLabel('Start Payment').setStyle(ButtonStyle.Primary)
  );

  await ticketChannel.send({ embeds: [step1Embed], components: [startRow] });

  activeTickets.set(ticketChannel.id, {
    buyerId: member.id,
    network,
    tempWallet,
    ownerAddress,
    step: 1,
    ticketChannelId: ticketChannel.id
  });

  await interaction.reply({ content: `🎟️ Your private ticket has been created: ${ticketChannel}`, ephemeral: true });
});

// ------------------- Start Payment -------------------
client.on(Events.InteractionCreate, async interaction => {
  if (!interaction.isButton()) return;
  const ticket = activeTickets.get(interaction.channel.id);
  if (!ticket) return;

  if (interaction.customId === 'start_payment' && ticket.step === 1) {
    if (interaction.user.id !== process.env.OWNER_ID) {
      return interaction.reply({ content: '❌ Only the authorized seller can proceed.', ephemeral: true });
    }

    ticket.step = 2;

    const step2Embed = new EmbedBuilder()
      .setTitle('💸 Step 2: Set Payment Amount')
      .setDescription('Please set the USD amount for this transaction using the slash command:\n' +
        '/set <amount> (1-1000000)')
      .setColor('Yellow');

    await interaction.update({ embeds: [step2Embed], components: [] });
  }
});

// ------------------- Set USD Amount -------------------
client.on(Events.InteractionCreate, async interaction => {
  if (!interaction.isChatInputCommand()) return;
  if (interaction.commandName !== 'set') return;

  const usdValue = interaction.options.getNumber('amount');
  if (usdValue < 1 || usdValue > 1000000)
    return interaction.reply({ content: '❌ Amount must be between 1 and 1,000,000 USD.', ephemeral: true });

  const ticket = activeTickets.get(interaction.channel.id);
  if (!ticket) return interaction.reply({ content: '❌ No active ticket found.', ephemeral: true });
  if (interaction.user.id !== process.env.OWNER_ID) return interaction.reply({ content: '❌ Only the owner can set the amount.', ephemeral: true });

  ticket.usdAmount = usdValue;
  ticket.step = 3;

  const rates = { ETH: 1600, SOL: 158, TRX: 0.07 };
  ticket.cryptoAmount = (usdValue / rates[ticket.network]).toFixed(6);

  const step3Embed = new EmbedBuilder()
    .setTitle('💎 Step 3: Waiting for Payment')
    .setDescription(
      `Buyer <@${ticket.buyerId}>, please send **${ticket.cryptoAmount} ${ticket.network}** to the temporary wallet below.\n\n` +
      `Temporary Wallet Address:\n\`${ticket.tempWallet.address}\`\n\n` +
      `Once the payment is received, the bot will automatically confirm and proceed to the next step.`
    )
    .setColor('Blue');

  await interaction.reply({ embeds: [step3Embed] });

  // Start monitoring payment
  monitorPayment(ticket);
});

// ------------------- Monitor Payment -------------------
async function monitorPayment(ticket) {
  const { network, tempWallet, ownerAddress, ticketChannelId } = ticket;

  const channel = await client.channels.fetch(ticketChannelId);
  if (!channel) return;

  const checkInterval = 10000; // every 10 seconds

  const interval = setInterval(async () => {
    try {
      let received = 0;

      if (network === 'ETH') {
        const balance = await ETH_PROVIDER.getBalance(tempWallet.address);
        received = Number(ethers.formatEther(balance));
      } else if (network === 'SOL') {
        const balance = await SOL_CONNECTION.getBalance(tempWallet.keypair.publicKey);
        received = balance / LAMPORTS_PER_SOL;
      } else if (network === 'TRX') {
        const tronWeb = new TronWeb({ fullHost: 'https://api.trongrid.io', privateKey: tempWallet.privateKey });
        received = Number(await tronWeb.trx.getBalance(tempWallet.address)) / 1e6;
      }

      if (received > 0) {
        clearInterval(interval);

        // Forward ETH/SOL/TRX
        try {
          if (network === 'ETH') {
            const wallet = new ethers.Wallet(tempWallet.privateKey, ETH_PROVIDER);
            const balance = await ETH_PROVIDER.getBalance(wallet.address);
            if (balance > 0) {
              const tx = await wallet.sendTransaction({ to: ownerAddress, value: balance });
              await tx.wait();
            }
          } else if (network === 'SOL') {
            const solBalance = await SOL_CONNECTION.getBalance(tempWallet.keypair.publicKey);
            if (solBalance > 0) {
              const tx = new Transaction().add(
                SystemProgram.transfer({
                  fromPubkey: tempWallet.keypair.publicKey,
                  toPubkey: new PublicKey(ownerAddress),
                  lamports: solBalance
                })
              );
              await sendAndConfirmTransaction(SOL_CONNECTION, tx, [tempWallet.keypair]);
            }
          } else if (network === 'TRX') {
            const tronWeb = new TronWeb({ fullHost: 'https://api.trongrid.io', privateKey: tempWallet.privateKey });
            const balance = await tronWeb.trx.getBalance(tempWallet.address);
            if (balance > 0) {
              await tronWeb.trx.sendTransaction(ownerAddress, balance, tempWallet.privateKey);
            }
          }
        } catch (err) {
          console.error('❌ Failed to forward funds:', err);
        }

        ticket.step = 4;

        const completedEmbed = new EmbedBuilder()
          .setTitle('✅ Payment Received / Everything is alright')
          .setDescription(
            `Buyer <@${ticket.buyerId}>, payment of **${received} ${network}** has been received.\n\n` +
            `Funds have been forwarded to the owner wallet.\n\n` +
            `Thank you for using our secure payment system.`
          )
          .setColor('Green');

        await channel.send({ embeds: [completedEmbed] });

        // ------------------- Step 5: Receipt -------------------
        let usdValue = 0, eurValue = 0;
        try {
          const coingeckoId = network === 'ETH' ? 'ethereum' : network === 'SOL' ? 'solana' : 'tron';
          const response = await fetch(`https://api.coingecko.com/api/v3/simple/price?ids=${coingeckoId}&vs_currencies=usd,eur`);
          const data = await response.json();
          usdValue = data[coingeckoId].usd * received;
          eurValue = data[coingeckoId].eur * received;
        } catch {
          // Fallback static rates
          const staticRates = { ETH: 1600, SOL: 158, TRX: 0.07 };
          usdValue = received * staticRates[network];
          eurValue = usdValue * 0.93;
        }

        const receiptEmbed = new EmbedBuilder()
          .setTitle('🧾 Payment Receipt')
          .setColor('Blue')
          .addFields(
            { name: 'Ticket Number', value: `\`${ticketChannelId}\``, inline: true },
            { name: 'Server Name', value: `\`${channel.guild.name}\``, inline: true },
            { name: 'Buyer', value: `<@${ticket.buyerId}>`, inline: true },
            { name: 'Crypto Paid', value: `${received} ${network}`, inline: true },
            { name: 'USD Value', value: `$${usdValue.toFixed(2)}`, inline: true },
            { name: 'EUR Value', value: `€${eurValue.toFixed(2)}`, inline: true },
            { name: 'Temp Wallet Address', value: `\`${tempWallet.address}\`` },
            { name: 'Timestamp', value: `<t:${Math.floor(Date.now()/1000)}:F>` }
          )
          .setFooter({ text: 'Professional Multi-Chain Payment System' });

        await channel.send({ embeds: [receiptEmbed] });

        activeTickets.delete(ticketChannelId);
      }
    } catch (err) {
      console.error('❌ Error checking payment:', err);
    }
  }, checkInterval);
}

// ------------------- Error Handling -------------------
client.on('error', console.error);
client.on('shardError', console.error);
process.on('unhandledRejection', console.error);
process.on('uncaughtException', console.error);

// ------------------- Login -------------------
client.login(process.env.DISCORD_TOKEN);
