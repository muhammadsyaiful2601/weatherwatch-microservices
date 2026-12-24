<?php

namespace App\Console\Commands;

use App\Models\Favorite;
use App\Models\Notification;
use Illuminate\Console\Command;
use PhpAmqpLib\Connection\AMQPStreamConnection;

class ConsumeWeatherEvents extends Command
{
    protected $signature = 'weather:consume';
    protected $description = 'Consume weather.updated events from RabbitMQ';

    public function handle()
    {
        $host = env('RABBITMQ_HOST', 'rabbitmq');
        $port = (int) env('RABBITMQ_PORT', 5672);
        $user = env('RABBITMQ_USER', 'rabbit_user');
        $pass = env('RABBITMQ_PASS', 'rabbit_secret_password');

        $this->info(json_encode([
            'service' => 'subscription-consumer',
            'level' => 'INFO',
            'message' => "Connecting to RabbitMQ at {$host}:{$port}",
        ]));

        $connection = new AMQPStreamConnection($host, $port, $user, $pass);
        $channel = $connection->channel();

        $channel->exchange_declare('weather.events', 'topic', false, true, false);
        $channel->queue_declare('subscription.weather_updated', false, true, false, false);
        $channel->queue_bind('subscription.weather_updated', 'weather.events', 'weather.updated');

        $callback = function ($msg) {
            $data = json_decode($msg->body, true);
            $location = $data['location'] ?? '';

            if ($location) {
                $cityKeyword = trim(explode(',', $location)[0]);
                $subscribers = Favorite::where('is_subscribed', true)
                    ->where('location', 'like', "%{$cityKeyword}%")
                    ->get();

                foreach ($subscribers as $fav) {
                    Notification::create([
                        'user_id' => $fav->user_id,
                        'location' => $location,
                        'title' => "Update Cuaca: {$location}",
                        'message' => "Suhu {$data['temperature']}°C, {$data['condition']}, kelembapan {$data['humidity']}%.",
                        'payload' => $data,
                        'is_read' => false,
                    ]);
                }

                $this->info(json_encode([
                    'service' => 'subscription-consumer',
                    'level' => 'INFO',
                    'event' => 'weather.updated',
                    'location' => $location,
                    'notified_count' => $subscribers->count(),
                ]));
            }

            $msg->ack();
        };

        $channel->basic_consume('subscription.weather_updated', '', false, false, false, false, $callback);

        while ($channel->is_consuming()) {
            $channel->wait();
        }

        $channel->close();
        $connection->close();
    }
}
